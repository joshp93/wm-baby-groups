import assert from "node:assert/strict";
import test from "node:test";
import { kmlUrl, parseSnapshot, snapshotUrl } from "./snapshot-format";

const RECORD = {
  id: "abc123",
  kind: "session",
  title: "Stay and Play",
  description: "",
  schedule: {
    kind: "recurring",
    rrule: "FREQ=WEEKLY;BYDAY=WE",
    dtstart: "2026-12-09T10:00",
    durationMins: 90,
    timezone: "Europe/London",
  },
  venue: {
    name: "Somewhere",
    addressLines: ["A Road"],
    postcode: "B1 1AA",
    borough: "Birmingham",
    lat: 52.48,
    lng: -1.9,
  },
  price: { label: "Not stated", isFree: false },
  sourceUrl: "https://example.org",
  sourceName: "Example",
  tags: ["Stay & play"],
  ages: { minMonths: 0, maxMonths: 48 },
  status: "published",
  lastVerifiedAt: "2026-12-10",
};

test("accepts a bare array", () => {
  const listings = parseSnapshot([RECORD]);
  assert.equal(listings.length, 1);
  assert.equal(listings[0].title, "Stay and Play");
});

test("accepts a wrapped snapshot", () => {
  const listings = parseSnapshot({ generatedAt: "2026-12-10", listings: [RECORD] });
  assert.equal(listings.length, 1);
});

test("rejects a payload with no listings", () => {
  assert.throws(() => parseSnapshot({}), /no listings array/);
  assert.throws(() => parseSnapshot(null), /no listings array/);
});

test("rejects a listing that breaks the schema", () => {
  assert.throws(
    () => parseSnapshot([{ ...RECORD, title: "" }]),
    /snapshot is not valid/,
  );
});

test("builds same-origin URLs when no base is given", () => {
  assert.equal(snapshotUrl(""), "/listings.json");
  assert.equal(kmlUrl(""), "/listings.kml");
});

test("builds absolute URLs when a base is given", () => {
  assert.equal(
    snapshotUrl("https://storage.googleapis.com/wm-baby-groups-data"),
    "https://storage.googleapis.com/wm-baby-groups-data/listings.json",
  );
  assert.equal(
    kmlUrl("https://storage.googleapis.com/wm-baby-groups-data"),
    "https://storage.googleapis.com/wm-baby-groups-data/listings.kml",
  );
});
