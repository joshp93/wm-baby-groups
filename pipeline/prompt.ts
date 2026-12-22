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
    "bookingUrl": "https://example.org/book or null",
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
- A course or term of several dated sessions on the same weekday (e.g. Mondays
  from 7 September to 14 December) is one weekly recurring session: put the
  weekday in "days" and the time in "slots", put the first date and the date
  range in "evidence", and do not set needsReview just because it is a course
  or only runs in term time.
- A session that runs once a month returns "monthly": {"nth": 2, "weekday": "FR"}
  for the second Friday, or "monthly": {"day": 8} for a fixed day. Leave "days"
  empty and put the times in "slots". Use this whenever the source says monthly
  rather than weekly.
- One listing per group, not per day or time. When the source lists the same
  group as separate events or rows (for example "Playgroup - Tuesday morning
  sessions" and "Playgroup - Thursday afternoon sessions", same venue, ages and
  price, even when their dates or times differ), return ONE record: every day
  in "days", the shared time in "slots" (or "slotsByDay" when days or sessions
  have different or extra times), and the shared title without the per-day
  suffix. Put first dates and date ranges in "evidence". This applies even when
  each day is sold as its own event or course. Never return separate records
  for the same group because of a different day or time, and do not add a
  review reason for combining them.
- "ages" is null when no age range is printed. An audience ("non-mobile
  babies", "new parents") is not an age range; only a printed number of months
  or years counts. Never a string.
- One-sided ranges count: "up to 2 years" means minMonths 0 and maxMonths 24;
  "4+" or "from 4 years" means minMonths 48 and maxMonths 48 once capped;
  "recently turned 3" means 36–36 months. Do not set needsReview just because
  only one bound was printed.
- An age stated as a single value without a range is exact: record it strictly
  as minMonths = maxMonths = that age. For example "Confident movers - 2 years"
  or "Movers 2 years" is 24–24 months, not 0–24; "Sensory play movers 2 years"
  is likewise 24–24. Do not widen an exact age into a guessed range.
- This directory is for baby and toddler groups, so 4 years (48 months) is the
  maximum age. If a source prints a higher upper bound ("under 5", "up to 7
  years"), record the range capped at 48 months (never above 48), put the
  printed wording in "evidence", and do not set needsReview just because the
  printed upper bound was higher.
- "bookingUrl" is the booking/ticket URL linked from a session's title or card
  (for example an Eventbrite link under the title). Use the URL shown in the
  page links; never invent one. Set it to null when no booking link is printed,
  and do not use the page's own site URL here.
- Try to get a session's details from the source page first. If its price, age
  range, dates or other printed details are missing, you may open that
  session's booking link from the page links to read them. Never complete a
  booking or purchase: do not enter personal details or press Book, Buy, Get
  tickets, Pay, Checkout, Register, Reserve, Continue, Confirm or Complete.
  Return the details you can read if a control could start a booking.
- "price" is null when nothing about cost is printed. Cost is often in prose,
  not a field: "free sessions", "£3 per child", "donations welcome". Quote the
  source's own wording in "label" and set "isFree" only when the source says it
  is free or there is no charge.
- A price of £0 / £0.00, "free of charge" or "funded" counts as free: set
  "isFree": true. Do not set needsReview just because the cost came from a
  general statement covering the sessions or because the page does not use the
  word "free".
- "contact" may be omitted entirely when nothing is printed. One channel is
  enough: never set needsReview because only an email or only a phone is
  printed.
- If a description mentions a shorter activity inside a printed session slot
  (e.g. "40 minutes of music followed by playtime" in a 09:45–10:45 slot), use
  the printed slot and do not flag it. Only flag a conflict when two printed
  times contradict each other.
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

