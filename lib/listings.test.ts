import assert from "node:assert/strict";
import test from "node:test";
import {
  filterOccurrences,
  filterUndated,
  listingMatchesDate,
  listingMatchesDay,
  listingMatchesTime,
  matchesFilters,
} from "./listings";
import { matchWeekdays, parseDateInput } from "./day-date-parse";
import type { Listing } from "./schema";
import type { Filters, Occurrence } from "./types";

function listing(ages: Listing["ages"]): Listing {
  return {
    id: "abc123",
    kind: "session",
    title: "Sensory play movers",
    description: "",
    schedule: null,
    venue: {
      name: "Hall",
      addressLines: ["Road"],
      postcode: "B1 1AA",
      borough: "Birmingham",
      lat: 52.48,
      lng: -1.9,
    },
    price: { label: "Free", isFree: true },
    sourceUrl: "https://example.org",
    sourceName: "Example",
    tags: [],
    ages,
    status: "published",
    lastVerifiedAt: "2026-12-14",
  };
}

const filters = (ageBand: string | null): Filters => ({
  query: "",
  days: [],
  date: null,
  timeFrom: null,
  timeTo: null,
  ageBand,
  freeOnly: false,
  tags: [],
  location: null,
  radiusMiles: 5,
});

test("an exact age matches every band that contains it", () => {
  const exact = listing({ minMonths: 24, maxMonths: 24 });

  assert.equal(matchesFilters(exact, filters("1-2y")), true);
  assert.equal(matchesFilters(exact, filters("2-4y")), true);
  assert.equal(matchesFilters(exact, filters("0-6m")), false);
  assert.equal(matchesFilters(exact, filters("6-12m")), false);
});

test("open ranges still match overlapping bands", () => {
  const underFive = listing({ minMonths: 0, maxMonths: 48 });

  assert.equal(matchesFilters(underFive, filters("2-4y")), true);
  assert.equal(matchesFilters(underFive, filters("0-6m")), true);
  assert.equal(matchesFilters(listing(null), filters("2-4y")), false);
});

test("filters by distance from a selected location", () => {
  const venue = listing(null);
  const nearby = {
    ...filters(null),
    location: { label: "Near the hall", lat: 52.48, lng: -1.9 },
    radiusMiles: 1,
  };
  const faraway = {
    ...filters(null),
    location: { label: "Handsworth", lat: 52.51, lng: -1.93 },
    radiusMiles: 1,
  };

  assert.equal(matchesFilters(venue, nearby), true);
  assert.equal(matchesFilters(venue, faraway), false);
});

test("matches a weekday printed in the schedule", () => {
  const weekday: Listing = {
    ...listing(null),
    schedule: {
      kind: "recurring",
      rrule: "FREQ=WEEKLY;BYDAY=MO,WE",
      dtstart: "2026-12-14T10:00",
      durationMins: 60,
      timezone: "Europe/London",
    },
  };
  const monthly: Listing = {
    ...listing(null),
    schedule: {
      kind: "recurring",
      rrule: "FREQ=MONTHLY;BYDAY=2FR",
      dtstart: "2026-12-11T10:00",
      durationMins: 60,
      timezone: "Europe/London",
    },
  };

  assert.equal(listingMatchesDay(weekday, 1), true);
  assert.equal(listingMatchesDay(weekday, 2), false);
  assert.equal(listingMatchesDay(monthly, 5), true);
  assert.equal(listingMatchesDay(listing(null), 1), false);
});

test("filters occurrences by specific date, weekday and start-time range", () => {
  const group: Listing = {
    ...listing(null),
    schedule: {
      kind: "recurring",
      rrule: "FREQ=WEEKLY;BYDAY=TU",
      dtstart: "2026-12-15T10:30",
      durationMins: 60,
      timezone: "Europe/London",
    },
  };
  const occurrences: Occurrence[] = [
    { listing: group, start: new Date("2026-12-22T10:30:00Z"), end: null },
    { listing: group, start: new Date("2026-12-23T15:00:00Z"), end: null },
    { listing: group, start: new Date("2026-12-29T10:30:00Z"), end: null },
  ];
  const base = filters(null);

  assert.deepEqual(
    filterOccurrences(occurrences, { ...base, date: "2026-12-22" }).map(
      (occurrence) => occurrence.start.toISOString(),
    ),
    ["2026-12-22T10:30:00.000Z"],
  );
  assert.equal(
    filterOccurrences(occurrences, { ...base, days: [2] }).length,
    2,
  );
  assert.equal(
    filterOccurrences(occurrences, { ...base, days: [2, 3] }).length,
    3,
  );
  assert.equal(
    filterOccurrences(occurrences, {
      ...base,
      timeFrom: "10:00",
      timeTo: "11:00",
    }).length,
    2,
  );
  assert.deepEqual(
    filterOccurrences(occurrences, { ...base, timeFrom: "15:00" }).map(
      (occurrence) => occurrence.start.toISOString(),
    ),
    ["2026-12-23T15:00:00.000Z"],
  );
  assert.equal(
    filterOccurrences(occurrences, {
      ...base,
      date: "2026-12-22",
      timeFrom: "11:00",
    }).length,
    0,
  );
});

test("admin date and time matchers follow the printed schedule", () => {
  const group: Listing = {
    ...listing(null),
    schedule: {
      kind: "recurring",
      rrule: "FREQ=WEEKLY;BYDAY=TU",
      dtstart: "2026-12-15T10:00",
      timezone: "Europe/London",
      slotsByDay: {
        TU: [{ start: "10:00", end: "10:45" }, { start: "12:00" }],
      },
    },
  };

  assert.equal(listingMatchesDate(group, "2026-12-22"), true);
  assert.equal(listingMatchesDate(group, "2026-12-23"), false);
  assert.equal(listingMatchesDate(listing(null), "2026-12-22"), false);
  assert.equal(listingMatchesTime(group, "10:00", "11:30"), true);
  assert.equal(listingMatchesTime(group, "11:00", "11:30"), false);
  assert.equal(listingMatchesTime(group, null, "12:00"), true);
  assert.equal(listingMatchesTime(listing(null), "10:00", null), false);
});

test("recognises weekday abbreviations and multiple days", () => {
  assert.deepEqual(matchWeekdays("wed"), [3]);
  assert.deepEqual(matchWeekdays("fri"), [5]);
  assert.deepEqual(matchWeekdays("tues"), [2]);
  assert.deepEqual(matchWeekdays("s"), []);
  assert.deepEqual(matchWeekdays("sunday"), [0]);
});

test("parses several date formats", () => {
  const today = new Date("2026-12-22T12:00:00Z");
  for (const input of [
    "2026-12-22",
    "22/12/2026",
    "22-12-26",
    "22.12.2026",
    "22/12",
    "22 Dec 2026",
    "22nd December 2026",
    "Dec 22",
  ]) {
    assert.equal(parseDateInput(input, today)?.dateKey, "2026-12-22", input);
  }
  assert.equal(parseDateInput("31/02/2026", today), null);
  assert.equal(parseDateInput("wed", today), null);
});

test("undated listings are hidden by date or time filters but not day filters", () => {
  const undated = listing(null);
  const base = filters(null);

  assert.equal(filterUndated([undated], { ...base, days: [2] }).length, 1);
  assert.equal(
    filterUndated([undated], { ...base, date: "2026-12-22" }).length,
    0,
  );
  assert.equal(
    filterUndated([undated], { ...base, timeFrom: "10:00" }).length,
    0,
  );
});
