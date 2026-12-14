import assert from "node:assert/strict";
import test from "node:test";
import type { Listing } from "../../lib/schema";
import { markMissing, mergeListing } from "./merge";
import type { StoredListing } from "./types";

function listing(overrides: Partial<Listing> = {}): Listing {
  return {
    id: "abc123",
    kind: "session",
    title: "Little Dwellings",
    description: "",
    schedule: {
      kind: "recurring",
      rrule: "FREQ=WEEKLY;BYDAY=WE",
      dtstart: "2026-12-09T14:00",
      durationMins: 75,
      timezone: "Europe/London",
    },
    venue: {
      name: "Four Dwellings Primary Academy",
      addressLines: ["Quinton Road West", "Quinton"],
      postcode: "B32 1PJ",
      borough: "Birmingham",
      lat: 52.45,
      lng: -1.98,
    },
    price: { label: "Not stated", isFree: false },
    sourceUrl: "https://example.org",
    sourceName: "Example",
    tags: ["Stay & play"],
    ages: { minMonths: 0, maxMonths: 48 },
    status: "published",
    locationPrecision: "address",
    lastVerifiedAt: "2026-12-08",
    ...overrides,
  };
}

function stored(overrides: Partial<StoredListing> = {}): StoredListing {
  return {
    id: "abc123",
    sourceId: "example-source",
    listing: listing(),
    firstSeenAt: "2026-12-01T10:00:00.000Z",
    lastSeenAt: "2026-12-01T10:00:00.000Z",
    lastRunId: "run-1",
    missCount: 0,
    updatedAt: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
}

const NOW = "2026-12-08T10:00:00.000Z";

test("first sighting is added and stamped", () => {
  const result = mergeListing({
    existing: null,
    incoming: listing(),
    sourceId: "example-source",
    runId: "run-2",
    now: NOW,
  });

  assert.equal(result.change, "added");
  assert.equal(result.stored.firstSeenAt, NOW);
  assert.equal(result.stored.lastSeenAt, NOW);
  assert.equal(result.stored.missCount, 0);
});

test("an identical run is unchanged", () => {
  const result = mergeListing({
    existing: stored(),
    incoming: listing({ lastVerifiedAt: "2026-12-08" }),
    sourceId: "example-source",
    runId: "run-2",
    now: NOW,
  });

  assert.equal(result.change, "unchanged");
  assert.deepEqual(result.fields, []);
  assert.equal(result.stored.lastSeenAt, NOW);
});

test("a changed title is reported by field", () => {
  const result = mergeListing({
    existing: stored(),
    incoming: listing({ title: "Little Dwellings Baby Group" }),
    sourceId: "example-source",
    runId: "run-2",
    now: NOW,
  });

  assert.equal(result.change, "changed");
  assert.deepEqual(result.fields, ["title"]);
});

test("a human override beats the extractor", () => {
  const result = mergeListing({
    existing: stored({
      listing: listing({ title: "Corrected Name" }),
      overrides: { title: "Corrected Name" },
    }),
    incoming: listing({ title: "Extractor Name" }),
    sourceId: "example-source",
    runId: "run-2",
    now: NOW,
  });

  assert.equal(result.stored.listing.title, "Corrected Name");
  assert.equal(result.change, "unchanged");
});

test("a rejected record stays rejected", () => {
  const result = mergeListing({
    existing: stored({ review: { status: "rejected" } }),
    incoming: listing({ status: "published" }),
    sourceId: "example-source",
    runId: "run-2",
    now: NOW,
  });

  assert.equal(result.stored.listing.status, "rejected");
});

test("an approved record stays published despite a failing gate", () => {
  const result = mergeListing({
    existing: stored({ review: { status: "approved" } }),
    incoming: listing({
      status: "needs_review",
      reviewReasons: ["no date or time, and no contact details"],
    }),
    sourceId: "example-source",
    runId: "run-2",
    now: NOW,
  });

  assert.equal(result.stored.listing.status, "published");
  assert.deepEqual(result.stored.listing.reviewReasons, []);
});

test("an undecided record carries the gate's review reasons", () => {
  const reasons = ["no date or time, and no contact details"];
  const result = mergeListing({
    existing: stored({ listing: listing({ status: "needs_review" }) }),
    incoming: listing({ status: "needs_review", reviewReasons: reasons }),
    sourceId: "example-source",
    runId: "run-2",
    now: NOW,
  });

  assert.equal(result.stored.listing.status, "needs_review");
  assert.deepEqual(result.stored.listing.reviewReasons, reasons);
});

test("an expired record comes back when seen again", () => {
  const result = mergeListing({
    existing: stored({ listing: listing({ status: "expired" }), missCount: 2 }),
    incoming: listing({ status: "published" }),
    sourceId: "example-source",
    runId: "run-2",
    now: NOW,
  });

  assert.equal(result.change, "changed");
  assert.equal(result.stored.listing.status, "published");
  assert.equal(result.stored.missCount, 0);
});

test("one miss does not expire a record", () => {
  const result = markMissing(stored(), "run-2", NOW);

  assert.equal(result.stored.missCount, 1);
  assert.equal(result.justExpired, false);
  assert.equal(result.stored.listing.status, "published");
});

test("two consecutive misses expire a record", () => {
  const first = markMissing(stored(), "run-2", NOW);
  const second = markMissing(first.stored, "run-3", NOW);

  assert.equal(second.justExpired, true);
  assert.equal(second.stored.listing.status, "expired");
  assert.equal(second.stored.missCount, 2);
});

test("a rejected record is never expired", () => {
  const first = markMissing(
    stored({ listing: listing({ status: "rejected" }) }),
    "run-2",
    NOW,
  );
  const second = markMissing(first.stored, "run-3", NOW);

  assert.equal(second.justExpired, false);
  assert.equal(second.stored.listing.status, "rejected");
});
