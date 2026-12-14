import assert from "node:assert/strict";
import test from "node:test";
import {
  hasPostcode,
  parseAges,
  parseChangesDialog,
  parseTimeRange,
} from "./changes-dialog";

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

test("reads 24-hour, 12-hour and am/pm-less times", () => {
  const range = (text: string) => {
    const parsed = parseTimeRange(text);
    return parsed ? `${parsed.start}-${parsed.end}` : null;
  };

  assert.equal(range("Friday 13:15 - 14:00Available to Sandwell"), "13:15-14:00");
  assert.equal(range("Sunday 3:30pm - 4:15pm Available"), "15:30-16:15");
  assert.equal(range("Wednesday 5pm - 7:30pmAvailable"), "17:00-19:30");
  assert.equal(range("Saturday 1 - 2pm"), "13:00-14:00");
  assert.equal(range("Wednesday 11 - 12noon"), "11:00-12:00");
  assert.equal(range("Monday 12 - 1pm"), "12:00-13:00");
  assert.equal(range("Thursday 6pm - 8pm"), "18:00-20:00");
  assert.equal(range("no times here"), null);
});

test("ignores age ranges that look like clock times", () => {
  const range = (text: string) => {
    const parsed = parseTimeRange(text);
    return parsed ? `${parsed.start}-${parsed.end}` : null;
  };

  assert.equal(range("Baby Massage 0-6 months"), null);
  assert.equal(range("Baby Massage 0-6 months Friday 13:15 - 14:00"), "13:15-14:00");
  assert.equal(range("ages 3-4 years, 10am - 11am"), "10:00-11:00");
});

test("parses a 12-hour dialog the site writes today", () => {
  const dialog = `Course Details Paediatric First Aid Awareness: (Tipton) for expectant & new parents/carers Full details » Tuesday, 12 January 2027 Tipton College, Alexandra Road, Tipton, DY4 7NR Wednesday 5pm - 7:30pmAvailable to Sandwell residentsSandwell Adult and Family Learning will lead this 2 hour course.`;

  const session = parseChangesDialog(dialog);
  assert.ok(session);
  assert.equal(session.date, "2027-01-12");
  assert.equal(session.start, "17:00");
  assert.equal(session.end, "19:30");
  assert.equal(session.venueName, "Tipton College");
  assert.deepEqual(session.addressLines, ["Alexandra Road", "Tipton"]);
  assert.equal(session.postcode, "DY4 7NR");
});

test("spotting a missing postcode marks an online session", () => {
  const online = `Course Details Ready, Steady, WEAN - Online Session Full details » Thursday, 28 January 2027 Online Thursday 6pm - 8pm Available to Sandwell residents`;
  assert.equal(hasPostcode(online), false);
  assert.equal(parseChangesDialog(online), null);
  assert.equal(hasPostcode("Tipton College, Alexandra Road, DY4 7NR"), true);
});

test("reads age ranges in several phrasings", () => {
  assert.deepEqual(parseAges("for ages 3-4 years"), { minMonths: 36, maxMonths: 48 });
  assert.deepEqual(parseAges("up to the age of 2 years"), { minMonths: 0, maxMonths: 24 });
  assert.deepEqual(parseAges("aged 8 weeks to beginning to sit"), null);
  assert.deepEqual(parseAges("6 months to 2 years"), { minMonths: 6, maxMonths: 24 });
  assert.equal(parseAges("no ages here"), null);
});
