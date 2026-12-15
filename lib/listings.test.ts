import assert from "node:assert/strict";
import test from "node:test";
import { listingMatchesDay, matchesFilters } from "./listings";
import type { Listing } from "./schema";
import type { Filters } from "./types";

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
  day: null,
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
