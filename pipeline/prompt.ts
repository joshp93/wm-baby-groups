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
    "schedule": {"days": ["MO"], "slots": [{"start": "10:00", "end": "11:00"}]},
    "termTimeOnly": false,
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
- "ages" is null when no age range is printed. Never a string.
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

