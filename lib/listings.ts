import { expandSchedule } from "./schedule";
import type { AgeRange, Filters, Listing, Occurrence } from "./types";

/** Days of sessions shown on the map at once. */
export const WINDOW_DAYS = 14;

const EARTH_RADIUS_MILES = 3958.8;
const WEEKDAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

const timeFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const weekdayFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  weekday: "long",
  day: "numeric",
  month: "long",
});

export const DAY_LABELS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

export const AGE_BANDS: Array<{ id: string; label: string; range: AgeRange }> = [
  { id: "0-6m", label: "0–6 mths", range: { minMonths: 0, maxMonths: 6 } },
  { id: "6-12m", label: "6–12 mths", range: { minMonths: 6, maxMonths: 12 } },
  { id: "1-2y", label: "1–2 yrs", range: { minMonths: 12, maxMonths: 24 } },
  { id: "2-4y", label: "2–4 yrs", range: { minMonths: 24, maxMonths: 48 } },
];

/**
 * Counts records by review state so the UI can show what is withheld.
 *
 * @param records Listings to count.
 * @returns Counts per status.
 */
export function countByStatus(records: Listing[]): Record<string, number> {
  return records.reduce<Record<string, number>>((acc, listing) => {
    acc[listing.status] = (acc[listing.status] ?? 0) + 1;
    return acc;
  }, {});
}

/**
 * Extracts the day of the week for a wall-clock date (0 = Sunday).
 *
 * @param date Wall-clock date.
 * @returns Numeric weekday.
 */
export function weekdayOf(date: Date): number {
  return date.getUTCDay();
}

/**
 * Formats the start time of a session.
 *
 * @param date Wall-clock date.
 * @returns 24-hour time, e.g. `10:00`.
 */
export function formatTime(date: Date): string {
  return timeFormatter.format(date);
}

/**
 * Formats a session's start and end times, or just the start when the end is
 * unknown.
 *
 * @param start Wall-clock start.
 * @param end Wall-clock end, or null when unknown.
 * @returns A range such as `10:00–10:45`, or `10:00` on its own.
 */
export function formatTimeRange(start: Date, end: Date | null): string {
  const startText = timeFormatter.format(start);
  return end ? `${startText}–${timeFormatter.format(end)}` : startText;
}

/**
 * Produces a human heading for a group of sessions.
 *
 * @param date Wall-clock date.
 * @param today Reference date used for "Today"/"Tomorrow".
 * @returns Heading text.
 */
export function formatDayHeading(date: Date, today: Date): string {
  const dayDiff = Math.round(
    (startOfDay(date).getTime() - startOfDay(today).getTime()) / 86_400_000,
  );

  if (dayDiff === 0) return "Today";
  if (dayDiff === 1) return "Tomorrow";
  return weekdayFormatter.format(date);
}

/**
 * Trims a date down to midnight so day comparisons ignore the clock.
 *
 * @param date Date to normalise.
 * @returns A new Date at 00:00 UTC.
 */
export function startOfDay(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}

/**
 * Describes how recently a record was checked against its source.
 *
 * @param isoDate Verification date, `yyyy-mm-dd`.
 * @param today Reference date.
 * @returns Text such as `Checked 3 days ago`.
 */
export function formatVerified(isoDate: string, today: Date): string {
  const verified = new Date(`${isoDate}T00:00:00Z`);
  const days = Math.round(
    (startOfDay(today).getTime() - verified.getTime()) / 86_400_000,
  );

  if (days <= 0) return "Checked today";
  if (days === 1) return "Checked yesterday";
  return `Checked ${days} days ago`;
}

export interface ListingSummary {
  listing: Listing;
  /** The soonest session in the active window. */
  next: Occurrence;
  occurrences: Occurrence[];
}

/**
 * Collapses sessions into one row per listing.
 *
 * A weekly group appears once, with its schedule and the number of sessions in
 * the window, rather than as fourteen separate rows.
 *
 * @param occurrences Sessions inside the active window, sorted by start.
 * @returns One summary per listing, ordered by next session.
 */
export function summariseListings(occurrences: Occurrence[]): ListingSummary[] {
  const byListing = new Map<string, ListingSummary>();

  for (const occurrence of occurrences) {
    const existing = byListing.get(occurrence.listing.id);

    if (existing) {
      existing.occurrences.push(occurrence);
      continue;
    }

    byListing.set(occurrence.listing.id, {
      listing: occurrence.listing,
      next: occurrence,
      occurrences: [occurrence],
    });
  }

  return [...byListing.values()].sort(
    (a, b) =>
      a.next.start.getTime() - b.next.start.getTime() ||
      a.listing.title.localeCompare(b.listing.title),
  );
}

/**
 * Applies the non-temporal filters to a single listing.
 *
 * @param listing Listing to test.
 * @param filters Active filters; the day filter is handled by the caller.
 * @returns True when the listing matches.
 */
export function matchesFilters(listing: Listing, filters: Filters): boolean {
  const query = filters.query.trim().toLowerCase();
  const band = filters.ageBand
    ? AGE_BANDS.find((candidate) => candidate.id === filters.ageBand)
    : undefined;

  if (filters.freeOnly && !listing.price.isFree) return false;

  if (band) {
    if (!listing.ages) return false;
    // Inclusive: an exact age (minMonths === maxMonths) must match the bands
    // that contain it, e.g. 24–24 months belongs to both 1–2 yrs and 2–4 yrs.
    const overlaps =
      listing.ages.minMonths <= band.range.maxMonths &&
      listing.ages.maxMonths >= band.range.minMonths;
    if (!overlaps) return false;
  }

  if (
    filters.tags.length > 0 &&
    !filters.tags.some((tag) => listing.tags.includes(tag))
  ) {
    return false;
  }

  if (filters.location) {
    const distance = distanceMiles(
      listing.venue.lat,
      listing.venue.lng,
      filters.location.lat,
      filters.location.lng,
    );
    if (distance > filters.radiusMiles) return false;
  }

  if (query) {
    const haystack = [
      listing.title,
      listing.description,
      listing.venue.name,
      listing.venue.borough,
      listing.venue.postcode,
      listing.sourceName,
      ...listing.tags,
    ]
      .join(" ")
      .toLowerCase();
    if (!haystack.includes(query)) return false;
  }

  return true;
}

/**
 * Parses a wall-clock date key as midnight UTC.
 *
 * @param value Date in `yyyy-mm-dd` form.
 * @returns Midnight UTC date, or null when malformed.
 */
export function dateFromKey(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Formats a wall-clock date key in readable UK style.
 *
 * @param value Date in `yyyy-mm-dd` form.
 * @returns e.g. `Tuesday, 22 December 2026`, or the input when malformed.
 */
export function formatDateKey(value: string): string {
  const date = dateFromKey(value);
  if (!date) return value;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
}

/**
 * Converts an `HH:MM` time to minutes after midnight.
 *
 * @param value Time string, or null.
 * @returns Minutes after midnight, or null when missing or malformed.
 */
function timeMinutes(value: string | null): number | null {
  if (!value) return null;
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/**
 * Collects the distinct start times printed in a listing's schedule.
 *
 * @param listing Listing with a schedule.
 * @returns Start times in `HH:MM` form.
 */
function scheduledStartTimes(listing: Listing): string[] {
  const schedule = listing.schedule;
  if (!schedule) return [];

  const starts = new Set<string>();
  for (const slots of Object.values(schedule.slotsByDay ?? {})) {
    for (const slot of slots) starts.add(slot.start);
  }
  for (const slot of schedule.slots ?? []) starts.add(slot.start);
  if (starts.size === 0) starts.add(schedule.dtstart.slice(11, 16));
  return [...starts];
}

/**
 * Checks whether a listing has a session on a specific calendar date.
 *
 * @param listing Listing to test.
 * @param dateKey Date in `yyyy-mm-dd` form.
 * @returns True when the schedule runs on that date.
 */
export function listingMatchesDate(listing: Listing, dateKey: string): boolean {
  if (!listing.schedule) return false;
  const dayStart = dateFromKey(dateKey);
  if (!dayStart) return false;
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);
  return expandSchedule(listing.schedule, dayStart, dayEnd).length > 0;
}

/**
 * Checks whether a listing has any session starting inside a time range.
 *
 * @param listing Listing to test.
 * @param from Earliest start time `HH:MM`, or null.
 * @param to Latest start time `HH:MM`, or null.
 * @returns True when at least one printed start time falls in the range.
 */
export function listingMatchesTime(
  listing: Listing,
  from: string | null,
  to: string | null,
): boolean {
  if (!listing.schedule) return false;
  const fromMinutes = timeMinutes(from);
  const toMinutes = timeMinutes(to);
  if (fromMinutes === null && toMinutes === null) return true;

  return scheduledStartTimes(listing).some((start) => {
    const minutes = timeMinutes(start);
    if (minutes === null) return false;
    if (fromMinutes !== null && minutes < fromMinutes) return false;
    if (toMinutes !== null && minutes > toMinutes) return false;
    return true;
  });
}

/**
 * Great-circle distance between two points in miles.
 *
 * @param fromLat First latitude.
 * @param fromLng First longitude.
 * @param toLat Second latitude.
 * @param toLng Second longitude.
 * @returns Distance in miles.
 */
export function distanceMiles(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
): number {
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const deltaLat = toRadians(toLat - fromLat);
  const deltaLng = toRadians(toLng - fromLng);
  const a =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(toRadians(fromLat)) *
      Math.cos(toRadians(toLat)) *
      Math.sin(deltaLng / 2) ** 2;
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.sqrt(a));
}

/**
 * Checks whether a listing runs on a given weekday.
 *
 * Weekly recurring rules use every printed BYDAY; monthly nth-weekday rules
 * use the weekday part; one-offs use the date's weekday.
 *
 * @param listing Listing to test.
 * @param day Weekday number, 0 = Sunday.
 * @returns True when the schedule includes that weekday.
 */
export function listingMatchesDay(listing: Listing, day: number): boolean {
  const schedule = listing.schedule;
  if (!schedule) return false;

  const code = WEEKDAY_CODES[day];
  if (!code) return false;

  if (schedule.kind === "oneoff") {
    const date = new Date(`${schedule.dtstart.slice(0, 10)}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.getUTCDay() === day;
  }

  const byday = /BYDAY=([A-Z0-9,]+)/i.exec(schedule.rrule ?? "")?.[1];
  if (byday) {
    const codes = byday
      .split(",")
      .map((entry) => /([A-Z]{2})$/i.exec(entry)?.[1]?.toUpperCase())
      .filter((entry): entry is string => Boolean(entry));
    if (codes.length > 0) return codes.includes(code);
  }

  if (/FREQ=MONTHLY/i.test(schedule.rrule ?? "")) {
    const date = new Date(`${schedule.dtstart.slice(0, 10)}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.getUTCDay() === day;
  }

  return false;
}

/**
 * Applies the UI filters to a list of sessions.
 *
 * Activity chips and selected weekdays are OR-ed; age, date, time, price and
 * text filters are AND-ed. A time filter compares the session's start time,
 * inclusively.
 *
 * @param occurrences Sessions to filter.
 * @param filters Active filter state.
 * @returns Sessions that match every active constraint.
 */
export function filterOccurrences(
  occurrences: Occurrence[],
  filters: Filters,
): Occurrence[] {
  const fromMinutes = timeMinutes(filters.timeFrom);
  const toMinutes = timeMinutes(filters.timeTo);

  return occurrences.filter(({ listing, start }) => {
    if (
      filters.date !== null &&
      start.toISOString().slice(0, 10) !== filters.date
    ) {
      return false;
    }
    if (filters.days.length > 0 && !filters.days.includes(weekdayOf(start))) {
      return false;
    }
    if (fromMinutes !== null || toMinutes !== null) {
      const minutes = start.getUTCHours() * 60 + start.getUTCMinutes();
      if (fromMinutes !== null && minutes < fromMinutes) return false;
      if (toMinutes !== null && minutes > toMinutes) return false;
    }
    return matchesFilters(listing, filters);
  });
}

/**
 * Selects published listings that have no schedule.
 *
 * These cannot be placed on a day, so day/date/time filters do not apply to
 * them, except that undated listings are hidden once a specific date or time
 * filter is active.
 *
 * @param listings Listings to filter.
 * @param filters Active filter state.
 * @returns Undated listings that match the other filters.
 */
export function filterUndated(listings: Listing[], filters: Filters): Listing[] {
  if (
    filters.date !== null ||
    filters.timeFrom !== null ||
    filters.timeTo !== null
  ) {
    return [];
  }
  return listings.filter(
    (listing) => !listing.schedule && matchesFilters(listing, filters),
  );
}
