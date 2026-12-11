import assert from "node:assert/strict";
import test from "node:test";
import { parseAges, parseChangesDialog } from "./changes-dialog";

const DIALOG = `Course Details
                                
                            Zumbini - Mobile Children (Busy Bodies) for mobile children up to 4 years
        Full details » Friday, 11 December 2026
                    
                            Blackheath Library, 145 High Street, Blackheath, B65 0EA 
                
                Friday 13:15 - 14:00Available to Sandwell residentsThese sessions are suitable for mobile children up to the age of 4 yearsOur Zumbini course combines music and dance in can’t-stop, won’t-stop bonding and fun.
                            Book a placeClose`;

test("parses a real dialog", () => {
  const session = parseChangesDialog(DIALOG);
  assert.ok(session);
  assert.equal(session.title, "Zumbini - Mobile Children (Busy Bodies) for mobile children up to 4 years");
  assert.equal(session.date, "2026-12-11");
  assert.equal(session.start, "13:15");
  assert.equal(session.end, "14:00");
  assert.equal(session.venueName, "Blackheath Library");
  assert.deepEqual(session.addressLines, ["145 High Street", "Blackheath"]);
  assert.equal(session.postcode, "B65 0EA");
  assert.deepEqual(session.ages, { minMonths: 0, maxMonths: 48 });
  assert.ok(session.description.startsWith("These sessions are suitable"));
  assert.ok(session.description.endsWith("bonding and fun."));
});

test("rejects a dialog with no date, time or postcode", () => {
  assert.equal(parseChangesDialog("Course Details\nSomething\nBook a place"), null);
});

test("reads age ranges in several phrasings", () => {
  assert.deepEqual(parseAges("for ages 3-4 years"), { minMonths: 36, maxMonths: 48 });
  assert.deepEqual(parseAges("up to the age of 2 years"), { minMonths: 0, maxMonths: 24 });
  assert.deepEqual(parseAges("aged 8 weeks to beginning to sit"), null);
  assert.deepEqual(parseAges("6 months to 2 years"), { minMonths: 6, maxMonths: 24 });
  assert.equal(parseAges("no ages here"), null);
});
