import assert from "node:assert/strict";
import test from "node:test";
import {
  findPostcode,
  normalisePostcode,
  parseAgeRange,
  parseContact,
  splitVenueCell,
} from "./normalise";

test("normalises postcodes", () => {
  assert.equal(normalisePostcode("b12 9qh"), "B12 9QH");
  assert.equal(normalisePostcode("B129QH"), "B12 9QH");
  assert.equal(normalisePostcode("not a postcode"), null);
});

test("repairs Cyrillic lookalikes pasted from documents", () => {
  assert.equal(normalisePostcode("B18 4АН"), "B18 4AH");
});

test("repairs a letter O where the incode needs a zero", () => {
  assert.equal(normalisePostcode("B44 OEW"), "B44 0EW");
});

test("splits a venue cell whose postcode uses lookalikes", () => {
  const venue = splitVenueCell(
    "Summerfield Stay and Play Summerfield Primary School, 21 Cuthbert Road, B18 4АН",
  );
  assert.ok(venue);
  assert.equal(venue.postcode, "B18 4AH");
  assert.equal(venue.name, "Summerfield Stay and Play Summerfield Primary School");
  assert.deepEqual(venue.addressLines, ["21 Cuthbert Road"]);
});

test("detects a postcode where a letter O stands in for a zero", () => {
  const venue = splitVenueCell(
    "Garden and Grow Kingstanding Leisure Centre, Dulwich Road, B44 OEW",
  );
  assert.ok(venue);
  assert.equal(venue.postcode, "B44 0EW");
});

test("finds the last postcode in a cell", () => {
  assert.equal(
    findPostcode("Cannon Hill Park, Queens Ride, Birmingham, B12 9QH"),
    "B12 9QH",
  );
  assert.equal(findPostcode("no postcode here"), null);
});

test("splits a two-line cell into group, venue and address", () => {
  const venue = splitVenueCell(
    "Little Dwellings\nFour Dwellings Primary Academy, Quinton Road West, Quinton, B32 1PJ",
  );
  assert.ok(venue);
  assert.equal(venue.groupName, "Little Dwellings");
  assert.equal(venue.name, "Four Dwellings Primary Academy");
  assert.deepEqual(venue.addressLines, ["Quinton Road West", "Quinton"]);
  assert.equal(venue.postcode, "B32 1PJ");
});

test("keeps the group name as the venue when the second line is a street", () => {
  const venue = splitVenueCell(
    "Stone House Gang\n90 -92 Burnel Road, Birmingham, B29 5SN",
  );
  assert.ok(venue);
  assert.equal(venue.groupName, "Stone House Gang");
  assert.equal(venue.name, "Stone House Gang");
  assert.deepEqual(venue.addressLines, ["90 -92 Burnel Road", "Birmingham"]);
});

test("splits a venue cell on the first comma", () => {
  const venue = splitVenueCell(
    "Moorpool Toddler Group Moorpool Hall, The Circle, Harborne, B17 9DY",
  );
  assert.ok(venue);
  assert.equal(venue.name, "Moorpool Toddler Group Moorpool Hall");
  assert.deepEqual(venue.addressLines, ["The Circle", "Harborne"]);
  assert.equal(venue.postcode, "B17 9DY");
});

test("splits a venue cell whose group name is on its own line", () => {
  const venue = splitVenueCell(
    "Moorpool Toddler Group\nMoorpool Hall, The Circle, Harborne, B17 9DY",
  );
  assert.ok(venue);
  assert.equal(venue.groupName, "Moorpool Toddler Group");
  assert.equal(venue.name, "Moorpool Hall");
  assert.deepEqual(venue.addressLines, ["The Circle", "Harborne"]);
});

test("returns null when a venue cell has no postcode", () => {
  assert.equal(splitVenueCell("Somewhere in Birmingham"), null);
});

test("parses age ranges in years and months", () => {
  assert.deepEqual(parseAgeRange("0 to 4"), { minMonths: 0, maxMonths: 48 });
  assert.deepEqual(parseAgeRange("0-5 years"), { minMonths: 0, maxMonths: 60 });
  assert.deepEqual(parseAgeRange("0 to 18 months"), { minMonths: 0, maxMonths: 18 });
  assert.deepEqual(parseAgeRange("up to 5"), { minMonths: 0, maxMonths: 60 });
  assert.equal(parseAgeRange(""), null);
});

test("parses a contact cell holding a phone and an email", () => {
  const contact = parseContact("0121 566 6666 (option 2) contactus@example.org");
  assert.equal(contact.phone, "01215666666");
  assert.equal(contact.email, "contactus@example.org");
});

test("returns an empty contact when the cell is blank", () => {
  assert.deepEqual(parseContact(""), {});
});
