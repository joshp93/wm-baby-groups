import { RRule } from "rrule";
import type { Listing, Occurrence, Schedule } from "./types";

const MAX_SESSIONS_PER_LISTING = 60;

export interface ExpandedSession {
  start: Date;
  /** Null when the source prints only a start time. */
  end: Date | null;
}

/**
 * Interprets a stored wall-clock time as UTC so the clock face never shifts.
 * Every schedule in the store is Europe/London local time, so parsing it as
 * UTC keeps 10:00 reading as 10:00 all year round, with no DST arithmetic.
 *
 * @param value Wall-clock ISO string without an offset, e.g. `2026-01-07T10:00`.
 * @returns A Date whose UTC fields match the wall clock.
 */
function toWallClockDate(value: string): Date {
  const withSeconds = value.length === 16 ? `${value}:00` : value;
  return new Date(`${withSeconds}Z`);
}

/**
 * Formats a Date as an RFC 5545 UTC timestamp (`20260107T100000Z`).
 *
 * @param date Wall-clock date to format.
 * @returns The ICS timestamp.
 */
function toIcsTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}00Z`
  );
}

/**
 * Converts `HH:MM` to minutes from midnight.
 *
 * @param value 24-hour time.
 * @returns Minutes from midnight, or null when malformed.
 */
function minutesOf(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

const DAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

const SHORT_DAYS: Record<string, string> = {
  MO: "Mon",
  TU: "Tue",
  WE: "Wed",
  TH: "Thu",
  FR: "Fri",
  SA: "Sat",
  SU: "Sun",
};

/**
 * Returns the times a schedule runs on a given weekday.
 *
 * Per-day slots win when present; otherwise the day runs the shared slots, or
 * the single time encoded in `dtstart`/`durationMins`.
 *
 * @param schedule Stored schedule.
 * @param start Wall-clock date parsed from `dtstart`.
 * @param dayCode Weekday code for the date being expanded.
 * @returns Start and end times for the day.
 */
function timesOf(
  schedule: Schedule,
  start: Date,
  dayCode: string,
): Array<{ start: string; end?: string }> {
  if (schedule.slotsByDay) {
    const byDay: Record<string, Array<{ start: string; end?: string }>> =
      schedule.slotsByDay;
    return byDay[dayCode] ?? [];
  }
  if (schedule.slots?.length) return schedule.slots;

  const startMinutes = start.getUTCHours() * 60 + start.getUTCMinutes();
  const format = (minutes: number) =>
    `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(
      minutes % 60,
    ).padStart(2, "0")}`;

  if (schedule.durationMins === undefined) {
    return [{ start: format(startMinutes) }];
  }

  const endMinutes = startMinutes + schedule.durationMins;
  return [{ start: format(startMinutes), end: format(endMinutes) }];
}

/**
 * Expands a schedule into the individual sessions falling inside a window.
 *
 * @param schedule The stored recurrence rule.
 * @param windowStart First instant to include.
 * @param windowEnd Exclusive end of the window.
 * @returns Sessions in ascending order.
 */
export function expandSchedule(
  schedule: Schedule,
  windowStart: Date,
  windowEnd: Date,
): ExpandedSession[] {
  const start = toWallClockDate(schedule.dtstart);

  const build = (day: Date): ExpandedSession[] => {
    const dayCode = DAY_CODES[day.getUTCDay()];
    const slots = timesOf(schedule, start, dayCode);

    return slots.flatMap((slot): ExpandedSession[] => {
      const slotStart = new Date(day.getTime());
      const startMinutes = minutesOf(slot.start);
      if (startMinutes === null) return [];

      slotStart.setUTCHours(
        Math.floor(startMinutes / 60),
        startMinutes % 60,
        0,
        0,
      );

      if (!slot.end) return [{ start: slotStart, end: null }];
      const endMinutes = minutesOf(slot.end);
      if (endMinutes === null) return [{ start: slotStart, end: null }];

      const slotEnd = new Date(slotStart.getTime());
      slotEnd.setUTCHours(Math.floor(endMinutes / 60), endMinutes % 60, 0, 0);
      if (slotEnd <= slotStart) slotEnd.setTime(slotEnd.getTime() + 86_400_000);

      return [{ start: slotStart, end: slotEnd }];
    });
  };

  if (schedule.kind === "oneoff") {
    return start >= windowStart && start < windowEnd ? build(start) : [];
  }

  if (!schedule.rrule) return [];

  const rule = RRule.fromString(
    `DTSTART:${toIcsTimestamp(start)}\nRRULE:${schedule.rrule}`,
  );

  const days = rule
    .between(windowStart, windowEnd, true)
    .slice(0, MAX_SESSIONS_PER_LISTING);

  return days
    .flatMap(build)
    .filter((session) => session.start >= windowStart && session.start < windowEnd)
    .slice(0, MAX_SESSIONS_PER_LISTING);
}

const longDateFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});

const RRULE_DAYS: Record<string, string> = {
  SU: "Sunday",
  MO: "Monday",
  TU: "Tuesday",
  WE: "Wednesday",
  TH: "Thursday",
  FR: "Friday",
  SA: "Saturday",
};

const ORDINALS = ["first", "second", "third", "fourth", "fifth"];

/**
 * Adds the ordinal suffix to a number.
 *
 * @param value Positive integer.
 * @returns e.g. `1st`, `2nd`, `23rd`, `11th`.
 */
function ordinalSuffix(value: number): string {
  const mod100 = value % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${value}th`;
  return `${value}${["th", "st", "nd", "rd"][value % 10] ?? "th"}`;
}

/**
 * Describes a schedule in plain English for the map panel and KML export.
 *
 * @param schedule The stored recurrence rule.
 * @returns Text such as `Every Wednesday, 10:00–12:00 and 13:00–14:30`.
 */
export function describeSchedule(schedule: Schedule): string {
  const start = toWallClockDate(schedule.dtstart);
  const slotText = (slot: { start: string; end?: string }) =>
    slot.end ? `${slot.start}–${slot.end}` : slot.start;

  if (schedule.slotsByDay) {
    const parts = Object.entries(schedule.slotsByDay).map(
      ([day, slots]) =>
        `${SHORT_DAYS[day] ?? day} ${slots
          .map((slot) => slotText(slot))
          .join(" and ")}`,
    );

    return schedule.kind === "oneoff"
      ? `${longDateFormatter.format(start)}, ${parts.join(" · ")}`
      : parts.join(" · ");
  }

  const times = timesOf(schedule, start, "MO")
    .map((slot) => slotText(slot))
    .join(" and ");

  if (schedule.kind === "oneoff") {
    return `${longDateFormatter.format(start)}, ${times}`;
  }

  const rule = schedule.rrule ?? "";

  if (/FREQ=MONTHLY/i.test(rule)) {
    const nth = /\bBYDAY=(\d)([A-Z]{2})\b/i.exec(rule);
    const monthDay = /\bBYMONTHDAY=(\d{1,2})\b/i.exec(rule);

    const when = nth
      ? `Monthly on the ${ORDINALS[Number(nth[1]) - 1] ?? nth[1]} ${RRULE_DAYS[nth[2].toUpperCase()] ?? nth[2]}`
      : monthDay
        ? `Monthly on the ${ordinalSuffix(Number(monthDay[1]))}`
        : "Monthly";

    return `${when}, ${times}`;
  }

  const dayCodes = /BYDAY=([A-Z,]+)/.exec(rule)?.[1]?.split(",");
  const days = (dayCodes ?? [])
    .map((code) => RRULE_DAYS[code])
    .filter(Boolean);

  const dayText =
    days.length === 0
      ? "Weekly"
      : days.length === 1
        ? `Every ${days[0]}`
        : `Every ${days.slice(0, -1).join(", ")} and ${days.at(-1)}`;

  return `${dayText}, ${times}`;
}

/**
 * Builds every upcoming session for a set of listings.
 *
 * @param listings Listings to expand.
 * @param from Instant the window starts at.
 * @param days Window length in days.
 * @returns Occurrences sorted by start time, then title.
 */
export function buildOccurrences(
  listings: Listing[],
  from: Date,
  days: number,
): Occurrence[] {
  const windowStart = new Date(
    Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()),
  );
  const windowEnd = new Date(windowStart.getTime() + days * 86_400_000);

  const occurrences: Occurrence[] = [];

  for (const listing of listings) {
    if (!listing.schedule) continue;
    for (const session of expandSchedule(listing.schedule, windowStart, windowEnd)) {
      occurrences.push({
        listing,
        start: session.start,
        end: session.end,
      });
    }
  }

  return occurrences.sort(
    (a, b) =>
      a.start.getTime() - b.start.getTime() ||
      a.listing.title.localeCompare(b.listing.title),
  );
}


