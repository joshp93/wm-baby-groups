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
  /** One entry per session in the day; several means it runs more than once. */
  slots: ParsedSlot[];
  termTimeOnly: boolean;
  /** True when the day/time pairing is not knowable from the text. */
  ambiguous: boolean;
  raw: string;
}

const RANGE_PATTERN =
  /(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:to|-|–|until)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/g;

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
 * afternoon, which is what `1.00 to 2:30` and `6.30 to 8.00` mean in practice.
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
 * Extracts weekday codes in the order they appear, without duplicates.
 *
 * @param text Normalised schedule text.
 * @returns RRULE day codes.
 */
function extractDays(text: string): string[] {
  const days: string[] = [];

  for (const match of text.matchAll(/\b([a-z]+)\b/g)) {
    const token = match[1];
    const code = DAY_CODES[token] ?? DAY_CODES[token.replace(/s$/, "")];
    if (code && !days.includes(code)) days.push(code);
  }

  return days;
}

/**
 * Parses free-text schedules such as `Wednesday 2.00 to 3.15` or
 * `Tuesday, Thursday 10.00 to 11.30, 1.00 to 2:30`.
 *
 * Several time ranges on the same day are treated as sessions run more than
 * once that day, which is how these listings actually work. Ranges that
 * overlap cannot be a sequence of sessions, so those stay ambiguous.
 *
 * @param input Raw `Days and times` value.
 * @returns Parsed schedule, or null when no time range can be read.
 */
export function parseDaysAndTimes(input: string): ParsedSchedule | null {
  const raw = input.trim();
  if (!raw) return null;

  const text = normaliseText(raw);
  const termTimeOnly = /term[-\s]?time/.test(text);
  const days = extractDays(text);

  const ranges: Array<{ start: number; end: number }> = [];

  for (const match of text.matchAll(RANGE_PATTERN)) {
    const start = toMinutes(match[1], match[2], match[3]);
    const end = toMinutes(match[4], match[5], match[6]);

    if (start === null || end === null) continue;

    const normalisedEnd = end <= start ? end + 12 * 60 : end;
    if (normalisedEnd <= start) continue;

    ranges.push({ start, end: normalisedEnd });
  }

  if (ranges.length === 0) return null;

  const unique = ranges.filter(
    (range, index) =>
      ranges.findIndex(
        (other) => other.start === range.start && other.end === range.end,
      ) === index,
  );

  unique.sort((a, b) => a.start - b.start);
  const overlapping = unique.some(
    (range, index) => index > 0 && range.start < unique[index - 1].end,
  );

  return {
    days,
    slots: unique.map((range) => ({
      start: formatMinutes(range.start),
      end: formatMinutes(range.end),
    })),
    termTimeOnly,
    ambiguous: days.length === 0 || overlapping,
    raw,
  };
}
