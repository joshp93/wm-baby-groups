export const DAY_CODES: Record<string, string> = {
  monday: "MO",
  mon: "MO",
  tuesday: "TU",
  tues: "TU",
  tue: "TU",
  wednesday: "WE",
  weds: "WE",
  wed: "WE",
  thursday: "TH",
  thurs: "TH",
  thur: "TH",
  thu: "TH",
  friday: "FR",
  fri: "FR",
  saturday: "SA",
  sat: "SA",
  sunday: "SU",
  sun: "SU",
};

export interface ParsedSlot {
  /** `HH:MM`, 24-hour. */
  start: string;
  end: string;
}

export interface ParsedSchedule {
  /** Weekday codes the session runs on. */
  days: string[];
  /** Slots shared by every day. Absent when the days differ. */
  slots?: ParsedSlot[];
  /** Per-day slots, when the days don't all run the same times. */
  slotsByDay?: Record<string, ParsedSlot[]>;
  termTimeOnly: boolean;
  /** True when the day/time pairing is not knowable from the text. */
  ambiguous: boolean;
  raw: string;
}

const RANGE_SOURCE =
  /(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:to|-|–|until)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/g;

interface Range {
  start: number;
  end: number;
}

/**
 * Rewrites the ways councils write times into something parseable.
 *
 * @param input Raw `Days and times` text.
 * @returns Lowercase text with times normalised to `HH:MM`.
 */
function normaliseText(input: string): string {
  return input
    .toLowerCase()
    .replace(/\bnoon\b|\bmidday\b/g, "12pm")
    .replace(/a\.?\s?m\.?/g, "am")
    .replace(/p\.?\s?m\.?/g, "pm")
    .replace(/(\d{1,2})\.(\d{2})/g, "$1:$2")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Converts a matched time to minutes from midnight.
 *
 * Times without an am/pm suffix and with an hour of 7 or less are treated as
 * afternoon, which is what `1.00 to 2:30` means in practice.
 *
 * @param hour Hour digits.
 * @param minute Optional minute digits.
 * @param suffix `am`, `pm` or undefined.
 * @returns Minutes from midnight, or null when the value is impossible.
 */
function toMinutes(
  hour: string,
  minute: string | undefined,
  suffix: string | undefined,
): number | null {
  let hours = Number(hour);
  const minutes = minute ? Number(minute) : 0;

  if (hours > 23 || minutes > 59) return null;

  if (suffix === "pm" && hours < 12) hours += 12;
  if (suffix === "am" && hours === 12) hours = 0;
  if (!suffix && hours <= 7) hours += 12;

  return hours * 60 + minutes;
}

/**
 * Formats minutes from midnight as `HH:MM`.
 *
 * @param minutes Minutes from midnight.
 * @returns Zero-padded 24-hour time.
 */
function formatMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60) % 24;
  const rest = minutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}

/**
 * Reads the weekday code for a word, allowing plurals.
 *
 * @param token Lowercase word.
 * @returns The code, or undefined when it is not a day.
 */
function dayCodeFor(token: string): string | undefined {
  return DAY_CODES[token] ?? DAY_CODES[token.replace(/s$/, "")];
}

interface Event {
  index: number;
  kind: "day" | "range";
  code?: string;
  range?: Range;
}

/**
 * Walks the text in order, recording which day names and which time ranges
 * appear where. Order is what lets us tell "different times on different days"
 * from "the same times every day".
 *
 * @param text Normalised schedule text.
 * @returns Events sorted by position.
 */
function scanEvents(text: string): Event[] {
  const events: Event[] = [];

  for (const match of text.matchAll(/\b([a-z]+)\b/g)) {
    const code = dayCodeFor(match[1]);
    if (code) events.push({ index: match.index ?? 0, kind: "day", code });
  }

  for (const match of text.matchAll(RANGE_SOURCE)) {
    const start = toMinutes(match[1], match[2], match[3]);
    const end = toMinutes(match[4], match[5], match[6]);
    if (start === null || end === null) continue;

    const normalisedEnd = end <= start ? end + 12 * 60 : end;
    if (normalisedEnd <= start) continue;

    events.push({
      index: match.index ?? 0,
      kind: "range",
      range: { start, end: normalisedEnd },
    });
  }

  return events.sort((a, b) => a.index - b.index);
}

/**
 * Groups events into day blocks: the days that were named, and the ranges that
 * followed them.
 *
 * @param events Ordered events.
 * @returns One group per run of days and its ranges.
 */
function groupEvents(events: Event[]): Array<{ days: string[]; ranges: Range[] }> {
  const groups: Array<{ days: string[]; ranges: Range[] }> = [];
  let pendingDays: string[] = [];
  let current: { days: string[]; ranges: Range[] } | null = null;

  for (const event of events) {
    if (event.kind === "day") {
      if (current && current.ranges.length > 0) {
        groups.push(current);
        current = null;
      }
      pendingDays.push(event.code ?? "");
      continue;
    }

    if (!current) {
      current = { days: [...pendingDays], ranges: [] };
      pendingDays = [];
    }

    if (event.range) current.ranges.push(event.range);
  }

  if (current) groups.push(current);
  return groups;
}

/**
 * Formats a range as a slot, dropping duplicates.
 *
 * @param ranges Ranges in source order.
 * @returns Slots, sorted by start time.
 */
function toSlots(ranges: Range[]): ParsedSlot[] {
  const seen = new Set<string>();
  const slots: ParsedSlot[] = [];

  for (const range of [...ranges].sort((a, b) => a.start - b.start)) {
    const slot = {
      start: formatMinutes(range.start),
      end: formatMinutes(range.end),
    };
    const key = `${slot.start}-${slot.end}`;
    if (seen.has(key)) continue;
    seen.add(key);
    slots.push(slot);
  }

  return slots;
}

/**
 * Parses free-text schedules such as `Wednesday 2.00 to 3.15` or
 * `Wednesday 9.30 to 11.30, 1.00 to 2.00, Thursday 9.30 to 11.30`.
 *
 * Time ranges that follow a day name belong to that day, so a cell can carry
 * different times on different days. Several ranges on one day are treated as
 * sessions run more than once that day. When the grouping is unknowable —
 * ranges before any day, or several days with several ranges that don't pair
 * up — the result is marked ambiguous rather than guessed.
 *
 * @param input Raw `Days and times` value.
 * @returns Parsed schedule, or null when no time range can be read.
 */
export function parseDaysAndTimes(input: string): ParsedSchedule | null {
  const raw = input.trim();
  if (!raw) return null;

  const text = normaliseText(raw);
  const termTimeOnly = /term[-\s]?time/.test(text);
  const groups = groupEvents(scanEvents(text));

  if (groups.length === 0) return null;

  const byDay: Record<string, ParsedSlot[]> = {};
  let ambiguous = false;

  for (const group of groups) {
    if (group.days.length === 0) {
      // Times with no day named at all.
      ambiguous = true;
      continue;
    }

    if (
      group.days.length > 1 &&
      group.ranges.length === group.days.length &&
      group.ranges.length > 1
    ) {
      // "Monday, Tuesday, Wednesday 9.30–11.00, 9.30–11.30, 9.30–11.30"
      group.days.forEach((day, index) => {
        byDay[day] = toSlots([group.ranges[index]]);
      });
      continue;
    }

    if (group.days.length > 1 && group.ranges.length > 1) {
      ambiguous = true;
    }

    for (const day of group.days) {
      byDay[day] = toSlots(group.ranges);
    }
  }

  const days = Object.keys(byDay);
  if (days.length === 0) {
    return { days: [], slots: [], termTimeOnly, ambiguous: true, raw };
  }

  for (const slots of Object.values(byDay)) {
    const overlapping = slots.some(
      (slot, index) => index > 0 && slot.start < (slots[index - 1]?.end ?? ""),
    );
    if (overlapping) ambiguous = true;
  }

  const signature = (day: string) => JSON.stringify(byDay[day]);
  const uniform = days.every((day) => signature(day) === signature(days[0]));

  return uniform
    ? { days, slots: byDay[days[0]], termTimeOnly, ambiguous, raw }
    : { days, slotsByDay: byDay, termTimeOnly, ambiguous, raw };
}
