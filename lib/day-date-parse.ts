export const WEEKDAY_LABELS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

const WEEKDAY_ALIASES: string[][] = [
  ["sunday", "sun", "sund"],
  ["monday", "mon", "mond"],
  ["tuesday", "tue", "tues", "tuesd"],
  ["wednesday", "wed", "weds", "wednes"],
  ["thursday", "thu", "thur", "thurs", "thursd"],
  ["friday", "fri", "frid"],
  ["saturday", "sat", "satur"],
];

const MONTHS: Record<string, number> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

export interface ParsedDate {
  /** `yyyy-mm-dd`. */
  dateKey: string;
  /** Long readable form, e.g. `Tuesday, 22 December 2026`. */
  label: string;
  /** Compact chip form, e.g. `Tue, 22 Dec 2026`. */
  chip: string;
}

/**
 * Builds a validated date key from calendar parts.
 *
 * @param year Four-digit year.
 * @param month Month, 1–12.
 * @param day Day of the month.
 * @returns `yyyy-mm-dd`, or null when the parts are not a real date.
 */
function toDateKey(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${year}-${pad(month)}-${pad(day)}`;
}

/**
 * Formats a date key as long and compact readable labels.
 *
 * @param year Four-digit year.
 * @param month Month, 1–12.
 * @param day Day of the month.
 * @returns Parsed date, or null when the date is invalid.
 */
function describeDate(year: number, month: number, day: number): ParsedDate | null {
  const dateKey = toDateKey(year, month, day);
  if (!dateKey) return null;
  const date = new Date(`${dateKey}T00:00:00Z`);
  const label = new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
  const chip = new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
  return { dateKey, label, chip };
}

/**
 * Recognises weekday names and common abbreviations from free text.
 *
 * @param input Text typed into the day/date box.
 * @returns Matching weekday numbers, 0 = Sunday.
 */
export function matchWeekdays(input: string): number[] {
  const normalized = input.toLowerCase().replace(/[^a-z]/g, "");
  if (normalized.length < 2) return [];

  const matches: number[] = [];
  WEEKDAY_ALIASES.forEach((aliases, index) => {
    if (aliases.some((alias) => alias === normalized || alias.startsWith(normalized))) {
      matches.push(index);
    }
  });
  return matches;
}

/**
 * Parses free text as a calendar date across several common formats.
 *
 * Supports `yyyy-mm-dd`, `dd/mm/yyyy`, `dd-mm-yyyy`, `dd.mm.yyyy`, two-digit
 * years, `dd/mm`, and named months such as `22 Dec 2026`, `22 December`,
 * `Dec 22` and ordinals like `22nd December`.
 *
 * @param input Text typed into the day/date box.
 * @param today Reference date for formats without a year.
 * @returns Parsed date details, or null when the text is not a date.
 */
export function parseDateInput(input: string, today = new Date()): ParsedDate | null {
  const text = input.trim().toLowerCase();
  if (!text) return null;

  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text);
  if (iso) {
    return describeDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }

  const numeric = /^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2,4}))?$/.exec(text);
  if (numeric) {
    const rawYear = numeric[3];
    const year = rawYear
      ? rawYear.length === 2
        ? 2000 + Number(rawYear)
        : Number(rawYear)
      : today.getFullYear();
    return describeDate(year, Number(numeric[2]), Number(numeric[1]));
  }

  const words = text.replace(/[.,]/g, " ").replace(/\s+/g, " ").trim();
  const dayMonth = /^(\d{1,2})(?:st|nd|rd|th)? ([a-z]+)(?: (\d{4}))?$/.exec(words);
  if (dayMonth && dayMonth[2] in MONTHS) {
    const year = dayMonth[3] ? Number(dayMonth[3]) : today.getFullYear();
    return describeDate(year, MONTHS[dayMonth[2]], Number(dayMonth[1]));
  }

  const monthDay = /^([a-z]+) (\d{1,2})(?:st|nd|rd|th)?(?: (\d{4}))?$/.exec(words);
  if (monthDay && monthDay[1] in MONTHS) {
    const year = monthDay[3] ? Number(monthDay[3]) : today.getFullYear();
    return describeDate(year, MONTHS[monthDay[1]], Number(monthDay[2]));
  }

  return null;
}
