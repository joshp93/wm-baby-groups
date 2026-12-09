import assert from "node:assert/strict";
import test from "node:test";
import { diffEditable, mergeOverrides } from "./records";
import type { Listing } from "./schema";

function listing(overrides: Partial<Listing> = {}): Listing {
  return {
    id: "abc",
    kind: "session",
    title: "Go-Woman Alliance",
    description: "",
    schedule: {
      kind: "recurring",
      rrule: "FREQ=WEEKLY;BYDAY=WE",
      dtstart: "2026-12-09T13:00",
      durationMins: 90,
      timezone: "Europe/London",
    },
    venue: {
      name: "Christ Church",
      addressLines: ["Burney Lane", "Ward End"],
      postcode: "B8 2AS",
      borough: "Birmingham",
      lat: 52.49,
      lng: -1.82,
    },
    price: { label: "Not stated", isFree: false },
    sourceUrl: "https://example.org",
    sourceName: "Example",
    tags: ["Stay & play"],
    ages: { minMonths: 0, maxMonths: 60 },
    status: "needs_review",
    locationPrecision: "address",
    lastVerifiedAt: "2026-12-09",
    ...overrides,
  };
}

test("reports no change for an identical listing", () => {
  assert.deepEqual(diffEditable(listing(), listing()), []);
});

test("reports only the fields that changed", () => {
  assert.deepEqual(diffEditable(listing(), listing({ title: "Fixed title" })), [
    "title",
  ]);
  assert.deepEqual(
    diffEditable(listing(), listing({ title: "Fixed", tags: ["Rhyme time"] })),
    ["title", "tags"],
  );
});

test("ignores fields a reviewer cannot edit", () => {
  const before = listing();
  const after = listing({ status: "published", id: "other", lastVerifiedAt: "2027-01-01" });
  assert.deepEqual(diffEditable(before, after), []);
});

test("accumulates overrides across edits", () => {
  const first = mergeOverrides(undefined, listing({ title: "One" }), ["title"]);
  const second = mergeOverrides(first, listing({ title: "One", tags: ["Free"] }), [
    "tags",
  ]);

  assert.equal(second.title, "One");
  assert.deepEqual(second.tags, ["Free"]);
});
