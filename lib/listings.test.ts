import assert from "node:assert/strict";
import test from "node:test";
import { matchesFilters } from "./listings";
import type { Listing } from "./schema";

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

const filters = (ageBand: string | null) => ({
  query: "",
  day: null,
  ageBand,
  freeOnly: false,
  tags: [],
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
