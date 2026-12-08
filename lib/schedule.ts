import { RRule } from "rrule";
import type { Listing, Occurrence, Schedule } from "./types";

const MAX_OCCURRENCES_PER_LISTING = 40;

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
 * Expands a schedule into the individual sessions falling inside a window.
 *
 * @param schedule The stored recurrence rule.
 * @param windowStart First instant to include.
 * @param windowEnd Exclusive end of the window.
 * @returns Start times, in ascending order.
 */
export function expandSchedule(
  schedule: Schedule,
  windowStart: Date,
  windowEnd: Date,
): Date[] {
  const start = toWallClockDate(schedule.dtstart);

  if (schedule.kind === "oneoff") {
    return start >= windowStart && start < windowEnd ? [start] : [];
  }

  if (!schedule.rrule) return [];

  const rule = RRule.fromString(
    `DTSTART:${toIcsTimestamp(start)}\nRRULE:${schedule.rrule}`,
  );

  return rule
    .between(windowStart, windowEnd, true)
    .slice(0, MAX_OCCURRENCES_PER_LISTING);
}

const clockFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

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

/**
 * Describes a schedule in plain English for the map panel and KML export.
 *
 * @param schedule The stored recurrence rule.
 * @returns Text such as `Every Wednesday, 10:00–10:45`.
 */
export function describeSchedule(schedule: Schedule): string {
  const start = toWallClockDate(schedule.dtstart);
  const end = new Date(start.getTime() + schedule.durationMins * 60_000);
  const times = `${clockFormatter.format(start)}–${clockFormatter.format(end)}`;

  if (schedule.kind === "oneoff") {
    return `${longDateFormatter.format(start)}, ${times}`;
  }

  const dayCodes = /BYDAY=([A-Z,]+)/.exec(schedule.rrule ?? "")?.[1]?.split(",");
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
    for (const start of expandSchedule(listing.schedule, windowStart, windowEnd)) {
      occurrences.push({
        listing,
        start,
        end: new Date(start.getTime() + listing.schedule.durationMins * 60_000),
      });
    }
  }

  return occurrences.sort(
    (a, b) =>
      a.start.getTime() - b.start.getTime() ||
      a.listing.title.localeCompare(b.listing.title),
  );
}
