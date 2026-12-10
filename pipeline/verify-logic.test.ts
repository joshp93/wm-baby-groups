import assert from "node:assert/strict";
import test from "node:test";
import type { Listing } from "../lib/schema";
import type { StoredListing } from "./store/types";
import {
  REVIEW_THRESHOLD,
  applyVerification,
  distanceMeters,
  failureReasons,
} from "./verify-logic";

const NOW = "2026-12-11T09:00:00.000Z";

const PASS = {
  sourceReachable: true,
  postcodeResolves: true,
  coordinatesMatch: true,
};

function record(overrides: Partial<StoredListing> = {}): StoredListing {
  const listing: Listing = {
    id: "abc",
    kind: "session",
    title: "Stay and Play",
    description: "",
    schedule: null,
    venue: {
      name: "Hall",
      addressLines: ["A Road"],
      postcode: "B1 1AA",
      borough: "Birmingham",
      lat: 52.48,
      lng: -1.9,
    },
    price: { label: "Not stated", isFree: false },
    sourceUrl: "https://example.org",
    sourceName: "Example",
    tags: [],
    ages: null,
    status: "published",
    flagReasons: ["no date or time in source"],
    lastVerifiedAt: "2026-12-01",
    ...(overrides.listing ?? {}),
  };

  return {
    id: "abc",
    sourceId: "example",
    listing,
    firstSeenAt: "2026-12-01T00:00:00.000Z",
    lastSeenAt: "2026-12-01T00:00:00.000Z",
    lastRunId: "run",
    missCount: 0,
    verifyFailures: 0,
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

test("a clean check refreshes the verified date", () => {
  const result = applyVerification(record(), PASS, NOW);

  assert.equal(result.status, "verified");
  assert.equal(result.stored.listing.lastVerifiedAt, "2026-12-11");
  assert.equal(result.stored.verifyFailures, 0);
});

test("a clean check keeps ingestion flags but clears verification ones", () => {
  const existing = record({
    listing: {
      ...record().listing,
      flagged: true,
      flagReasons: ["no date or time in source", "verification: source unreachable"],
    },
  });

  const result = applyVerification(existing, PASS, NOW);

  assert.deepEqual(result.stored.listing.flagReasons, ["no date or time in source"]);
  assert.equal(result.stored.listing.flagged, true);
});

test("one failure flags but keeps the record published", () => {
  const result = applyVerification(record(), { ...PASS, sourceReachable: false }, NOW);

  assert.equal(result.status, "flagged");
  assert.equal(result.stored.listing.status, "published");
  assert.equal(result.stored.verifyFailures, 1);
  assert.deepEqual(result.stored.listing.flagReasons, [
    "no date or time in source",
    "verification: source unreachable",
  ]);
});

test("repeated failures withhold the record for review", () => {
  let current = record();

  for (let attempt = 1; attempt <= REVIEW_THRESHOLD; attempt += 1) {
    const result = applyVerification(
      current,
      { ...PASS, postcodeResolves: false },
      NOW,
    );
    current = result.stored;
    assert.equal(result.status, attempt >= REVIEW_THRESHOLD ? "review" : "flagged");
  }

  assert.equal(current.listing.status, "needs_review");
  assert.equal(current.verifyFailures, REVIEW_THRESHOLD);
});

test("a recovery resets the failure count and the status", () => {
  const failing = record({
    verifyFailures: REVIEW_THRESHOLD,
    listing: { ...record().listing, status: "needs_review", flagged: true },
  });

  const result = applyVerification(failing, PASS, NOW);

  assert.equal(result.status, "verified");
  assert.equal(result.stored.verifyFailures, 0);
  assert.equal(result.stored.listing.status, "published");
});

test("rejected records are left alone", () => {
  const rejected = record({
    listing: { ...record().listing, status: "rejected" },
  });

  const result = applyVerification(rejected, { ...PASS, sourceReachable: false }, NOW);
  assert.equal(result.status, "skipped");
  assert.equal(result.stored, rejected);
});

test("describes each failing check", () => {
  assert.deepEqual(
    failureReasons({ sourceReachable: false, postcodeResolves: false, coordinatesMatch: false }),
    ["source unreachable", "postcode no longer resolves", "coordinates far from the postcode"],
  );
  assert.deepEqual(failureReasons(PASS), []);
});

test("measures distance between coordinates", () => {
  const birmingham = { lat: 52.4862, lng: -1.8904 };
  const solihull = { lat: 52.4128, lng: -1.7778 };

  const distance = distanceMeters(birmingham, solihull);
  assert.ok(distance > 10_000 && distance < 12_000, `got ${distance}`);
  assert.equal(distanceMeters(birmingham, birmingham), 0);
});


