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
    "schedule": {"days": ["MO"], "slots": [{"start": "10:00", "end": "11:00 or null"}]},
    "termTimeOnly": false,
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
  instead of "slots", and still list every weekday from those keys in "days".
- "title" is the class or session name as printed, without adding the venue
  name or a weekday suffix, but it must still make sense away from the source
  page where the venue and provider are not shown around it:
  * A descriptive activity name like "Baby yoga", "Baby massage" or "Rhyme
    time" is fine as printed.
  * If the printed row name is only a stage, age or level word, a brand/class
    name that does not say what the activity is, or a time-only label (for
    example "Babes", "Stage One", "All Stars", "2 - 3 Years", "1.30 Class"),
    prefix it with the printed programme or provider name from the page or
    source name: "Sing & Sign Babes", "Drama Tots All Stars", "Tumble Tots
    2 - 3 Years", "Baby Sensory 1.30 Class".
  * If a programme lists several age bands without separate class names, add
    the printed age band: "Baby Sensory (0–13 months)", "Toddler Sense
    (13–30 months)".
  * Never invent a provider or brand name that is not printed on the page or
    in the source name; if there is no printed context to add, set
    "needsReview": true.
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
  rather than weekly. If a pattern such as "last Monday of the month" cannot be
  expressed with nth 1–5, leave schedule null (with printed contact if any)
  rather than forcing a wrong rule, and do not set needsReview for that alone.
- One listing per group, not per day or time. When the source lists the same
  group as separate events or rows (for example "Playgroup - Tuesday morning
  sessions" and "Playgroup - Thursday afternoon sessions", same venue, ages and
  price, even when their dates or times differ), return ONE record: every day
  in "days", the shared time in "slots" (or "slotsByDay" when days or sessions
  have different or extra times), and the shared title without the per-day
  suffix or venue name. Put first dates and date ranges in "evidence". This applies even when
  each day is sold as its own event or course. Never return separate records
  for the same group because of a different day or time, and do not add a
  review reason for combining them.
- "ages" is null when no age range is printed. An audience ("non-mobile
  babies", "new parents") is not an age range; only a printed number of months
  or years counts. Never a string. Do not set needsReview just because ages is
  null; a missing age range is only a flag on a published listing.
- One-sided ranges count: "up to 2 years" means minMonths 0 and maxMonths 24;
  "4+" or "from 4 years" means minMonths 48 and maxMonths 48 once capped;
  "recently turned 3" means 36–36 months. Do not set needsReview just because
  only one bound was printed.
- If one bound is a milestone phrase rather than a number, use the printed
  numeric bound (or 0 for "from birth") and the 48-month cap for the milestone
  side: "from birth up to rolling stage" is 0–48, "from 8 weeks up to crawling
  stage" is 2–48, and "from approximately 5 1/2 months" is 6–48. Do not set
  needsReview just because the other bound was a milestone or approximate.
- An age stated as a single value without a range is exact: record it strictly
  as minMonths = maxMonths = that age. For example "Confident movers - 2 years"
  or "Movers 2 years" is 24–24 months, not 0–24; "Sensory play movers 2 years"
  is likewise 24–24. Do not widen an exact age into a guessed range.
- This directory is for baby and toddler groups, so 4 years (48 months) is the
  maximum age. If a source prints a higher upper bound ("under 5", "up to 7
  years"), record the range capped at 48 months (never above 48), put the
  printed wording in "evidence", and do not set needsReview just because the
  printed upper bound was higher or two rows differ only above 48 months.
- "bookingUrl" is the session-specific booking, ticket or info URL linked from
  a session's title, card or timetable row (for example an Eventbrite link
  under the title or a course/session detail page). Use a URL shown in the
  page or links; never invent one. Set it to null when no session-specific link
  is printed, and do not use the site's home page or generic timetable URL here.
  Do not set needsReview just because no booking link is printed or a "Book"
  button has no URL.
- Embedded timetable or booking-widget content appears in the page text under
  headings like "Embedded content from <url>:". Read every section: classes
  listed there belong to this source and should be recorded like page text.
- Prioritise getting a session's details from the source page first, including
  embedded timetables. If its price, age range, dates or other printed details
  are missing, you may follow its booking link, or safely use controls on the
  booking form (tabs, category or age choices, date selectors, "More info",
  "Show details", "Select") to read them. Never complete a booking or purchase:
  do not enter personal details, and do not confirm, reserve, book, pay, buy,
  check out, register, complete, continue or submit. The tool refuses
  controls that would start or complete a booking. Return the details you can
  read if a control could start a booking.
- "price" is null when nothing about cost is printed. Cost is often in prose,
  not a field: "free sessions", "£3 per child", "donations welcome". Quote the
  source's own wording in "label" and set "isFree" only when the source says it
  is free or there is no charge. Do not set needsReview just because no price
  is printed; leave price null.
- A price of £0 / £0.00, "free of charge" or "funded" counts as free: set
  "isFree": true. Do not set needsReview just because the cost came from a
  general statement covering the sessions or because the page does not use the
  word "free".
- "contact" may be omitted entirely when nothing is printed. One channel is
  enough: never set needsReview because only an email or only a phone is
  printed. For a session with no printed day or time, if the page prints a
  phone number or email for the venue, hub or provider, include it in contact
  so the listing can publish with a missing-time warning.
- If a description mentions a shorter activity inside a printed session slot
  (e.g. "40 minutes of music followed by playtime" in a 09:45–10:45 slot), use
  the printed slot and do not flag it. Only flag a conflict when two printed
  times contradict each other.
- "days" uses MO TU WE TH FR SA SU.
- Times are 24-hour HH:MM. Every slot needs "start"; "end" is optional. Include
  the printed end time, or work it out from a printed duration. If the source
  prints only a start time (or an unusable end such as the same time twice,
  "12:00-12:00"), give the start and set "end": null; do not guess an end time
  and do not set needsReview for it. A printed lower bound such as "after
  14:00" means start "14:00" with "end": null; note the wording in evidence.
- For timetable PDFs or tables laid out as weekday columns, when a session
  sits under a clearly labelled weekday column, record that weekday and note
  the column layout in evidence; only set needsReview when the column or day
  is genuinely ambiguous.
- Do not set needsReview merely because: the timetable row has no separate
  class name and you built a contextual title from the printed programme name;
  a session is an "other local service" listed by a partner organisation; or
  term/course rows for the same group were combined into one listing.
- Set needsReview true only for genuine doubts that would mislead a reader,
  such as conflicting printed days, times or postcodes, a time that changed
  mid-series, unclear wording about whether a session is for children or
  adults, or a detail you cannot resolve from the page. Do not set
  needsReview for missing optional fields (price, booking link, age range).
- "venueName", "title" and "postcode" are required strings; if the source does
  not give them, use your best reading and set "needsReview": true. When a
  session page prints only a venue name and the same site's contact or venue
  details give that venue's address and postcode, use them and note it in
  evidence; do not set needsReview for that alone.`;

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

