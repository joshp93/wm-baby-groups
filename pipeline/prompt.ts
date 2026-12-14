import type { SourceConfig } from "./sources";

/** Fields every record must have, in the order the model should emit them. */
export const RECORD_CONTRACT = `Return JSON exactly of this shape, with every field present:

{"records": [
  {
    "sourceRef": "free text identifying the row or card this came from",
    "title": "string",
    "category": "string or null",
    "description": "string, or empty",
    "venueName": "string",
    "addressLines": ["string"],
    "postcode": "string, e.g. B65 8JY",
    "schedule": {"days": ["MO"], "slots": [{"start": "10:00", "end": "11:00"}]},    "termTimeOnly": false,
    "ages": {"minMonths": 0, "maxMonths": 12},
    "price": {"label": "£3 per child", "isFree": false},
    "contact": {"phone": "+44...", "email": "..."},
    "confidence": 0.9,
    "needsReview": false,
    "reviewReasons": [],
    "evidence": {"venueName": "text as printed", "postcode": "text as printed"}
  }
]}

Rules for the shape:
- "schedule" is null when no day or time is printed. When days differ, use
  "slotsByDay": {"MO": [{"start": "09:30", "end": "11:00"}], "TU": [...]}
  instead of "slots".
- A session that prints a specific calendar date is a one-off: add
  "date": "2027-01-12" inside "schedule" and leave "days" empty. Use the date
  printed on the page, never one you work out from the weekday.
- A session that runs once a month returns "monthly": {"nth": 2, "weekday": "FR"}
  for the second Friday, or "monthly": {"day": 8} for a fixed day. Leave "days"
  empty and put the times in "slots". Use this whenever the source says monthly
  rather than weekly.
- One listing per group, not per weekday. When the source lists the same group
  as separate events or rows that differ only by day (for example "Playgroup -
  Tuesday morning sessions" and "Playgroup - Thursday morning sessions", same
  venue, ages and price), return ONE record: every day in "days", the shared
  time in "slots" (or "slotsByDay" when the days have different or extra
  times), and the shared title without the per-day suffix. This applies even
  when each day is sold as its own event or course. Never return one record per
  weekday for the same group.
- "ages" is null when no age range is printed. An audience ("non-mobile
  babies", "new parents") is not an age range; only a printed number of months
  or years counts. Never a string.
- This directory is for baby and toddler groups, so 4 years (48 months) is the
  maximum age. If a source prints a higher upper bound ("under 5", "up to 7
  years"), record the range capped at 48 months (never above 48), put the
  printed wording in "evidence", and do not set needsReview just because the
  printed upper bound was higher.
- "price" is null when nothing about cost is printed. Cost is often in prose,
  not a field: "free sessions", "£3 per child", "donations welcome". Quote the
  source's own wording in "label" and set "isFree" only when the source says it
  is free or there is no charge.
- "contact" may be omitted entirely when nothing is printed.
- "days" uses MO TU WE TH FR SA SU.
- Times are 24-hour HH:MM.
- "venueName", "title" and "postcode" are required strings; if the source does
  not give them, use your best reading and set "needsReview": true.`;

/**
 * Builds the user message for one document.
 *
 * @param source Source being extracted.
 * @param document Page text.
 * @returns Prompt text.
 */
export function buildPrompt(source: SourceConfig, document: string): string {
  return [
    `Source: ${source.name}`,
    `URL: ${source.url}`,
    "",
    RECORD_CONTRACT,
    "",
    "Document:",
    document,
  ].join("\n");
}

