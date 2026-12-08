import { extractTables } from "../html";
import {
  parseAgeRange,
  parseContact,
  splitVenueCell,
} from "../normalise";
import { parseDaysAndTimes } from "../schedule-text";
import type { ExtractionResult, ExtractedRecord, SkippedRow } from "./types";

const SESSION_HEADERS = ["centre", "age range", "days and times", "contact"];

/**
 * Checks whether a table uses the stay-and-play column layout.
 *
 * @param rows Table rows.
 * @returns True when the header row matches the expected columns.
 */
function isSessionTable(rows: string[][]): boolean {
  const header = rows[0]?.map((cell) => cell.trim().toLowerCase());
  if (!header || header.length < 4) return false;
  return SESSION_HEADERS.every((expected, index) => header[index] === expected);
}

/**
 * Extracts stay-and-play sessions from the Forward Steps hubs page.
 *
 * This is the deterministic reference extractor: it covers the clean HTML-table
 * source so the pipeline can run end to end without a model, and it doubles as
 * the baseline the agent brief is measured against.
 *
 * @param html Page markup.
 * @returns Records plus the rows that could not be used.
 */
export function extractBirminghamForwardSteps(html: string): ExtractionResult {
  const tables = extractTables(html);
  const records: ExtractedRecord[] = [];
  const skipped: SkippedRow[] = [];

  for (const table of tables) {
    if (!isSessionTable(table.rows)) continue;

    const district = table.heading.replace(/\s*district$/i, "").trim();

    table.rows.forEach((cells, rowIndex) => {
      const sourceRef = `table:${table.index}:row:${rowIndex}:${district}`;
      if (rowIndex === 0) return;

      const venue = splitVenueCell(cells[0] ?? "");
      if (!venue) {
        skipped.push({
          sourceRef,
          reason: "no postcode",
          detail: cells[0] ?? "",
        });
        return;
      }

      const parsed = parseDaysAndTimes(cells[2] ?? "");
      const ages = parseAgeRange(cells[1] ?? "");
      const contact = parseContact(cells[3] ?? "");
      const reviewReasons: string[] = [];

      if (!parsed) reviewReasons.push("schedule could not be read");
      if (parsed?.ambiguous) reviewReasons.push("schedule pairing unclear");

      // A cell listing several ranges is recorded once per range, all flagged.
      const slots = parsed?.slots ?? [null];

      for (const slot of slots) {
        records.push({
          sourceRef: slots.length > 1 ? `${sourceRef}:${slot?.start}` : sourceRef,
          title: venue.groupName ?? "Stay and Play",
          category: "Stay and Play",
          description: "",
          venueName: venue.name,
          addressLines: venue.addressLines,
          postcode: venue.postcode,
          schedule: slot
            ? { days: slot.days, start: slot.start, end: slot.end }
            : null,
          termTimeOnly: parsed?.termTimeOnly ?? false,
          ages,
          contact:
            contact.phone || contact.email
              ? { phone: contact.phone, email: contact.email }
              : undefined,
          confidence: reviewReasons.length === 0 ? 0.95 : 0.4,
          needsReview: reviewReasons.length > 0,
          reviewReasons,
          evidence: {
            venue: cells[0] ?? "",
            ages: cells[1] ?? "",
            schedule: cells[2] ?? "",
            contact: cells[3] ?? "",
          },
        });
      }
    });
  }

  return { records, skipped };
}
