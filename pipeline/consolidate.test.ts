import assert from "node:assert/strict";
import test from "node:test";
import type { ExtractedRecord } from "./extract/types";
import { consolidateRecords, titleBase } from "./consolidate";

function record(overrides: Partial<ExtractedRecord> = {}): ExtractedRecord {
  return {
    sourceRef: "ref",
    title: "Little Wild Ones - For children ages 1 - 5 years - Tuesday morning sessions",
    category: null,
    description: "A play-based programme.",
    venueName: "Warley Woods",
    addressLines: ["Warley Woods"],
    postcode: "B67 5ED",
    schedule: { days: ["TU"], slots: [{ start: "10:30", end: "12:00" }] },
    termTimeOnly: false,
    ages: { minMonths: 12, maxMonths: 48 },
    price: { label: "£60", isFree: false },
    confidence: 0.9,
    needsReview: false,
    reviewReasons: [],
    evidence: {},
    ...overrides,
  };
}

test("strips a per-day suffix from the title", () => {
  assert.equal(
    titleBase("Little Wild Ones - For children ages 1 – 5 years - Tuesday morning sessions"),
    "Little Wild Ones - For children ages 1 – 5 years",
  );
  assert.equal(titleBase("Playgroup - Thursday afternoon sessions"), "Playgroup");
  assert.equal(titleBase("Baby Club"), "Baby Club");
});

test("merges weekly day variants sharing one time", () => {
  const records = consolidateRecords([
    record(),
    record({
      title: "Little Wild Ones - For children ages 1 - 5 years - Thursday morning sessions",
      schedule: { days: ["TH"], slots: [{ start: "10:30", end: "12:00" }] },
    }),
  ]);

  assert.equal(records.length, 1);
  assert.equal(records[0].title, "Little Wild Ones - For children ages 1 - 5 years");
  assert.deepEqual(records[0].schedule, {
    days: ["TU", "TH"],
    slots: [{ start: "10:30", end: "12:00" }],
  });
});

test("uses slotsByDay when days have different times", () => {
  const records = consolidateRecords([
    record(),
    record({
      title: "Little Wild Ones - For children ages 1 - 5 years - Thursday afternoon sessions",
      schedule: { days: ["TH"], slots: [{ start: "13:00", end: "14:30" }] },
    }),
  ]);

  assert.equal(records.length, 1);
  assert.deepEqual(records[0].schedule, {
    days: ["TU", "TH"],
    slotsByDay: {
      TU: [{ start: "10:30", end: "12:00" }],
      TH: [{ start: "13:00", end: "14:30" }],
    },
  });
});

test("merges one-off variants on distinct weekdays into a weekly listing", () => {
  const records = consolidateRecords([
    record({
      title: "Little Wild Ones - Tuesday sessions",
      schedule: {
        days: [],
        slots: [{ start: "10:30", end: "12:00" }],
        oneOff: "2027-02-23T10:30",
      },
    }),
    record({
      title: "Little Wild Ones - Thursday sessions",
      schedule: {
        days: [],
        slots: [{ start: "10:30", end: "12:00" }],
        oneOff: "2027-02-25T10:30",
      },
    }),
  ]);

  assert.equal(records.length, 1);
  assert.deepEqual(records[0].schedule, {
    days: ["TU", "TH"],
    slots: [{ start: "10:30", end: "12:00" }],
  });
});

test("leaves one-offs on the same weekday alone", () => {
  const records = consolidateRecords([
    record({
      title: "Family forest school",
      schedule: {
        days: [],
        slots: [{ start: "10:30", end: "12:30" }],
        oneOff: "2026-12-19T10:30",
      },
    }),
    record({
      title: "Family forest school",
      schedule: {
        days: [],
        slots: [{ start: "10:30", end: "12:30" }],
        oneOff: "2027-01-30T10:30",
      },
    }),
  ]);

  assert.equal(records.length, 2);
});

test("does not merge different groups at the same venue", () => {
  const records = consolidateRecords([
    record(),
    record({ title: "Baby Sensory", schedule: { days: ["TU"], slots: [{ start: "10:30", end: "12:00" }] } }),
  ]);

  assert.equal(records.length, 2);
});

test("keeps the union of review reasons and the better price", () => {
  const records = consolidateRecords([
    record({
      title: "Little Wild Ones - Tuesday morning sessions",
      price: null,
      needsReview: true,
      reviewReasons: ["Ticket price not shown"],
    }),
    record({
      title: "Little Wild Ones - Thursday morning sessions",
      price: { label: "£60", isFree: false },
    }),
  ]);

  assert.equal(records.length, 1);
  assert.deepEqual(records[0].price, { label: "£60", isFree: false });
  assert.equal(records[0].needsReview, true);
  assert.deepEqual(records[0].reviewReasons, ["Ticket price not shown"]);
});
