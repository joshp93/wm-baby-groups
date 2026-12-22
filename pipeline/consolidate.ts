import type { ExtractedRecord, ExtractedSchedule } from "./extract/types";

const DAY_ORDER = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;
const DAY_NUMBER: Record<string, number> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

const WEEKDAY_WORD =
  "(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)";
const DAYPART_WORD = "(?:morning|afternoon|evening|am|pm)";
const DAY_SUFFIX = new RegExp(
  `[\\s\\-–—:,()]*\\b${WEEKDAY_WORD}(?:\\s*[&/+]\\s*${WEEKDAY_WORD})*\\b(?:\\s+${DAYPART_WORD})?(?:\\s+sessions?)?[\\s.,)]*$`,
  "i",
);

/**
 * Strips a trailing weekday (and day-part) suffix from a title.
 *
 * @param title Title as printed.
 * @returns The shared title without the per-day suffix.
 */
export function titleBase(title: string): string {
  let base = title.replace(/\s+/g, " ").trim();

  for (let pass = 0; pass < 3; pass += 1) {
    const next = base
      .replace(DAY_SUFFIX, "")
      .replace(/[\s\-–—:,]+$/, "")
      .trim();
    if (next === base) break;
    base = next;
  }

  return base;
}

/**
 * Returns the weekday code for an ISO date.
 *
 * @param date `yyyy-mm-dd`.
 * @returns Weekday code, or null when the date is malformed.
 */
function dayCodeOf(date: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;

  const day = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
  ).getUTCDay();

  return DAY_ORDER.find((code) => DAY_NUMBER[code] === day) ?? null;
}

interface Slot {
  start: string;
  end?: string;
}

type DaySlots = Record<string, Slot[]>;

interface Member {
  record: ExtractedRecord;
  kind: "weekly" | "oneoff";
  days: DaySlots;
}

/**
 * Expands a schedule into per-day slots.
 *
 * @param schedule Extracted schedule.
 * @returns Per-day slots, or null when the schedule cannot be merged.
 */
function toDaySlots(
  schedule: ExtractedSchedule,
): { kind: "weekly" | "oneoff"; days: DaySlots } | null {
  const valid = (slots: Slot[] | undefined) =>
    (slots ?? []).filter((slot) => Boolean(slot.start));

  if (schedule.monthly || schedule.oneOff) {
    if (!schedule.oneOff) return null;
    const day = dayCodeOf(schedule.oneOff.slice(0, 10));
    const slots = valid(schedule.slots);
    if (!day || slots.length === 0) return null;
    return { kind: "oneoff", days: { [day]: slots } };
  }

  if (!schedule.days || schedule.days.length === 0) return null;

  const days: DaySlots = {};
  for (const day of schedule.days) {
    const slots = valid(schedule.slotsByDay?.[day] ?? schedule.slots);
    if (slots.length === 0) return null;
    days[day] = slots;
  }

  return { kind: "weekly", days };
}

/**
 * Builds the grouping key for a record.
 *
 * @param base Shared title.
 * @param record Extracted record.
 * @returns Key identifying the group.
 */
function groupKey(base: string, record: ExtractedRecord): string {
  const normalise = (value: string) =>
    value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

  const ages = record.ages
    ? `${record.ages.minMonths}-${record.ages.maxMonths}`
    : "none";

  return [
    normalise(base),
    normalise(record.venueName),
    record.postcode?.replace(/\s+/g, "").toLowerCase() ?? "",
    ages,
  ].join("|");
}

/**
 * Deduplicates and sorts a list of slots.
 *
 * @param slots Slots to clean.
 * @returns Sorted unique slots.
 */
function cleanSlots(slots: Slot[]): Slot[] {
  const seen = new Map<string, Slot>();
  for (const slot of slots) {
    if (!slot.start) continue;
    const existing = seen.get(slot.start);
    if (!existing || (!existing.end && slot.end)) {
      seen.set(slot.start, slot);
    }
  }
  return [...seen.values()].sort((a, b) => a.start.localeCompare(b.start));
}

/**
 * Picks the most complete record in a group as the basis for the merge.
 *
 * @param members Records in the group.
 * @returns The best record.
 */
function primaryRecord(members: Member[]): ExtractedRecord {
  const score = (record: ExtractedRecord) =>
    (record.needsReview ? 0 : 4) +
    (record.price ? 4 : 0) +
    (record.ages ? 2 : 0) +
    (record.contact ? 1 : 0) +
    (record.bookingUrl ? 1 : 0) +
    (record.description ? 1 : 0);

  return [...members]
    .sort((a, b) => score(b.record) - score(a.record))
    .map((member) => member.record)[0];
}

/**
 * Merges a group of same-group records into one.
 *
 * @param base Shared title.
 * @param members Records to merge, at least two.
 * @returns The merged record.
 */
function mergeGroup(base: string, members: Member[]): ExtractedRecord {
  const perDay: DaySlots = {};
  for (const member of members) {
    for (const [day, slots] of Object.entries(member.days)) {
      perDay[day] = cleanSlots([...(perDay[day] ?? []), ...slots]);
    }
  }

  const days = DAY_ORDER.filter((day) => day in perDay);
  const signature = (day: string) => JSON.stringify(perDay[day]);
  const shared = days.every((day) => signature(day) === signature(days[0]));

  const schedule: ExtractedSchedule = shared
    ? { days: [...days], slots: perDay[days[0]] }
    : { days: [...days], slotsByDay: perDay };

  const records = members.map((member) => member.record);
  const primary = primaryRecord(members);
  const reasons = [...new Set(records.flatMap((record) => record.reviewReasons))];
  const contact = records.reduce<NonNullable<ExtractedRecord["contact"]>>(
    (acc, record) => ({
      ...acc,
      ...(record.contact?.phone ? { phone: record.contact.phone } : {}),
      ...(record.contact?.email ? { email: record.contact.email } : {}),
    }),
    {},
  );

  return {
    ...primary,
    title: base,
    sourceRef: records.map((record) => record.sourceRef).join(" + "),
    schedule,
    termTimeOnly: records.some((record) => record.termTimeOnly),
    ages: records.find((record) => record.ages)?.ages ?? null,
    price: records.find((record) => record.price)?.price ?? null,
    contact: Object.keys(contact).length > 0 ? contact : undefined,
    bookingUrl:
      records.find((record) => record.bookingUrl)?.bookingUrl ?? primary.bookingUrl,
    description:
      records
        .map((record) => record.description)
        .sort((a, b) => b.length - a.length)[0] ?? "",
    confidence: Math.max(...records.map((record) => record.confidence)),
    needsReview: records.some((record) => record.needsReview),
    reviewReasons: reasons,
    evidence: Object.assign({}, ...records.map((record) => record.evidence)),
  };
}

/**
 * Consolidates records that describe the same group on different days.
 *
 * Only weekly records (or one-offs on distinct weekdays with the same shared
 * title, venue and ages) are merged; anything else is left untouched.
 *
 * @param records Extracted records.
 * @returns Records with day variants folded into single listings.
 */
export function consolidateRecords(records: ExtractedRecord[]): ExtractedRecord[] {
  const expanded = records.map((record) => {
    const slots = record.schedule ? toDaySlots(record.schedule) : null;
    return {
      record,
      base: titleBase(record.title),
      slots,
    };
  });

  const groups = new Map<string, Member[]>();
  for (const item of expanded) {
    if (!item.slots) continue;
    const key = groupKey(item.base, item.record);
    const members = groups.get(key) ?? [];
    members.push({
      record: item.record,
      kind: item.slots.kind,
      days: item.slots.days,
    });
    groups.set(key, members);
  }

  const merged = new Map<string, ExtractedRecord | null>();
  for (const [key, members] of groups) {
    if (members.length < 2) {
      merged.set(key, null);
      continue;
    }

    const allWeekly = members.every((member) => member.kind === "weekly");
    const oneoffDays = members.flatMap((member) => Object.keys(member.days));
    const oneoffsDistinct =
      members.every((member) => member.kind === "oneoff") &&
      new Set(oneoffDays).size === members.length;

    merged.set(
      key,
      allWeekly || oneoffsDistinct
        ? mergeGroup(titleBase(members[0].record.title), members)
        : null,
    );
  }

  const emitted = new Set<string>();
  const out: ExtractedRecord[] = [];

  for (const item of expanded) {
    if (!item.slots) {
      out.push(item.record);
      continue;
    }

    const key = groupKey(item.base, item.record);
    const mergedRecord = merged.get(key);
    if (!mergedRecord) {
      out.push(item.record);
      continue;
    }
    if (emitted.has(key)) continue;
    emitted.add(key);
    out.push(mergedRecord);
  }

  return out;
}
