import assert from "node:assert/strict";
import test from "node:test";
import { boroughFromDistrict, decidePublication, isInsideRegion } from "./publication";
import { extractTables } from "./html";
import { listingIdFor } from "./identity";

const GOOD_GEO = { lat: 52.4862, lng: -1.8904 };

test("publishes a clean record without flags", () => {
  const decision = decidePublication({
    hasSchedule: true,
    geo: GOOD_GEO,
    availability: "public",
    schemaValid: true,
    locationPrecision: "address",
    hasAgeRange: true,
  });

  assert.equal(decision.status, "published");
  assert.equal(decision.flagged, false);
  assert.deepEqual(decision.flagReasons, []);
});

test("publishes a postcode-only record but flags it", () => {
  const decision = decidePublication({
    hasSchedule: true,
    geo: GOOD_GEO,
    availability: "public",
    schemaValid: true,
    locationPrecision: "postcode",
    hasAgeRange: true,
  });

  assert.equal(decision.status, "published");
  assert.equal(decision.flagged, true);
  assert.deepEqual(decision.flagReasons, ["postcode-only location"]);
});

test("flags a missing age range", () => {
  const decision = decidePublication({
    hasSchedule: true,
    geo: GOOD_GEO,
    availability: "public",
    schemaValid: true,
    locationPrecision: "address",
    hasAgeRange: false,
  });

  assert.equal(decision.status, "published");
  assert.deepEqual(decision.flagReasons, ["no age range in source"]);
});

test("blocks a record with no usable schedule", () => {
  const decision = decidePublication({
    hasSchedule: false,
    geo: GOOD_GEO,
    availability: "public",
    schemaValid: true,
    locationPrecision: "address",
    hasAgeRange: true,
  });

  assert.equal(decision.status, "needs_review");
  assert.deepEqual(decision.reviewReasons, ["no usable schedule"]);
});

test("blocks a record outside the region", () => {
  const decision = decidePublication({
    hasSchedule: true,
    geo: { lat: 53.4808, lng: -2.2426 },
    availability: "public",
    schemaValid: true,
    locationPrecision: "address",
    hasAgeRange: true,
  });

  assert.equal(decision.status, "needs_review");
  assert.deepEqual(decision.reviewReasons, ["outside the West Midlands"]);
});

test("blocks when public availability is in doubt", () => {
  const decision = decidePublication({
    hasSchedule: true,
    geo: GOOD_GEO,
    availability: "doubt",
    schemaValid: true,
    locationPrecision: "address",
    hasAgeRange: true,
  });

  assert.equal(decision.status, "needs_review");
  assert.ok(decision.reviewReasons.includes("public availability in doubt"));
});

test("carries extractor doubts through as blocking reasons", () => {
  const decision = decidePublication({
    hasSchedule: true,
    geo: GOOD_GEO,
    availability: "public",
    schemaValid: true,
    locationPrecision: "address",
    hasAgeRange: true,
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
