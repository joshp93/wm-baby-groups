import assert from "node:assert/strict";
import test from "node:test";
import { extractTables } from "./html";
import { listingIdFor } from "./identity";
import { boroughFromDistrict, decidePublication, isInsideRegion } from "./publication";

const GOOD_GEO = { lat: 52.4862, lng: -1.8904 };

const BASE = {
  hasSchedule: true,
  hasContact: true,
  geo: GOOD_GEO,
  availability: "public" as const,
  schemaValid: true,
  locationPrecision: "address" as const,
  hasAgeRange: true,
};

test("publishes a clean record without flags", () => {
  const decision = decidePublication({ ...BASE });

  assert.equal(decision.status, "published");
  assert.equal(decision.flagged, false);
  assert.deepEqual(decision.flagReasons, []);
});

test("publishes a postcode-only record but flags it", () => {
  const decision = decidePublication({ ...BASE, locationPrecision: "postcode" });

  assert.equal(decision.status, "published");
  assert.equal(decision.flagged, true);
  assert.deepEqual(decision.flagReasons, ["postcode-only location"]);
});

test("flags a missing age range", () => {
  const decision = decidePublication({ ...BASE, hasAgeRange: false });

  assert.equal(decision.status, "published");
  assert.deepEqual(decision.flagReasons, ["no age range in source"]);
});

test("publishes an undated listing when a contact is printed", () => {
  const decision = decidePublication({ ...BASE, hasSchedule: false });

  assert.equal(decision.status, "published");
  assert.equal(decision.flagged, true);
  assert.deepEqual(decision.flagReasons, ["no date or time in source"]);
});

test("holds an undated listing with no contact for review", () => {
  const decision = decidePublication({
    ...BASE,
    hasSchedule: false,
    hasContact: false,
  });

  assert.equal(decision.status, "needs_review");
  assert.deepEqual(decision.reviewReasons, [
    "no date or time, and no contact details",
  ]);
});

test("blocks a record outside the region", () => {
  const decision = decidePublication({
    ...BASE,
    geo: { lat: 53.4808, lng: -2.2426 },
  });

  assert.equal(decision.status, "needs_review");
  assert.deepEqual(decision.reviewReasons, ["outside the West Midlands"]);
});

test("blocks when public availability is in doubt", () => {
  const decision = decidePublication({ ...BASE, availability: "doubt" });

  assert.equal(decision.status, "needs_review");
  assert.ok(decision.reviewReasons.includes("public availability in doubt"));
});

test("carries extractor doubts through as blocking reasons", () => {
  const decision = decidePublication({
    ...BASE,
    extractorReview: ["schedule pairing unclear"],
  });

  assert.equal(decision.status, "needs_review");
  assert.deepEqual(decision.reviewReasons, ["schedule pairing unclear"]);
});

test("maps postcodes.io districts to boroughs", () => {
  assert.equal(boroughFromDistrict("Birmingham"), "Birmingham");
  assert.equal(boroughFromDistrict("sandwell"), "Sandwell");
  assert.equal(boroughFromDistrict("Wyre Forest"), null);
});

test("checks the region bounding box", () => {
  assert.equal(isInsideRegion(GOOD_GEO), true);
  assert.equal(isInsideRegion({ lat: 51.5072, lng: -0.1276 }), false);
});

test("extracts tables with their headings", () => {
  const html = `
    <div class="row">Edgbaston district</div>
    <table><tr><td>Centre</td><td>Age range</td><td>Days and times</td><td>Contact</td></tr>
    <tr><td>Moorpool Hall, The Circle, B17 9DY</td><td>0 to 4</td><td>Friday 10.00 to 11.30</td><td>&nbsp;</td></tr></table>
    <div class="row">Erdington district</div>
    <table><tr><td>Castle Vale</td><td>0 to 5</td></tr></table>
  `;

  const tables = extractTables(html);
  assert.equal(tables.length, 2);
  assert.equal(tables[0].heading, "Edgbaston district");
  assert.equal(tables[0].rows.length, 2);
  assert.equal(tables[0].rows[1][0], "Moorpool Hall, The Circle, B17 9DY");
  assert.equal(tables[0].rows[1][3], "");
  assert.equal(tables[1].heading, "Erdington district");
});

test("gives a session a stable id across runs", () => {
  const input = {
    venueName: "Doddington Family Hub",
    postcode: "B32 4EL",
    title: "Stay and Play",
    days: ["WE"],
    start: "14:00",
  };

  assert.equal(listingIdFor(input), listingIdFor({ ...input }));
  assert.notEqual(listingIdFor(input), listingIdFor({ ...input, start: "10:00" }));
  assert.notEqual(listingIdFor(input), listingIdFor({ ...input, days: ["TH"] }));
});

test("keeps recurring ids stable when a date is absent", () => {
  const input = {
    venueName: "Doddington Family Hub",
    postcode: "B32 4EL",
    title: "Stay and Play",
    days: ["WE"],
    start: "14:00",
  };

  // Pinned: changing the id material re-keys every record in production.
  assert.equal(listingIdFor(input), "e29615c479d5a6f8");
  assert.equal(listingIdFor({ ...input, date: undefined }), "e29615c479d5a6f8");
});

test("separates one-off sessions by date", () => {
  const input = {
    venueName: "Blackheath Library",
    postcode: "B65 0EA",
    title: "Zumbini",
    days: [] as string[],
    start: "13:15",
  };

  assert.equal(
    listingIdFor({ ...input, date: "2026-12-11" }),
    "db4b81ac5da25320",
  );
  assert.notEqual(
    listingIdFor({ ...input, date: "2026-12-11" }),
    listingIdFor({ ...input, date: "2026-12-18" }),
  );
});
