import { readFileSync } from "node:fs";
import { extractWithAgent } from "../agent";
import { toText } from "../html";
import type { SourceConfig } from "../sources";
import type { ExtractionResult, ExtractedRecord, SkippedRow } from "./types";

/** Sessions that book and date through the Changes portal. */
const CHANGES_PROGRAMME = /sandwell changes programme/i;

/**
 * Reports whether a session belongs to the Sandwell Changes programme.
 *
 * Those sessions are published from the booking portal, which carries their
 * actual dates, so they are not taken from this page.
 *
 * @param title Session title as printed.
 * @returns True when the portal owns the session.
 */
export function isChangesProgramme(title: string): boolean {
  return CHANGES_PROGRAMME.test(title);
}

/**
 * Collapses runs of whitespace so a multi-line source block fits one field.
 *
 * @param text Source text.
 * @returns The text with single spaces.
 */
function singleLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Extracts the under-5 sessions from the New Beginnings page.
 *
 * The page is prose, so the agent reads it; the Changes-programme blocks are
 * dropped here rather than in the brief, so the decision is visible in the run
 * report and cannot drift with the model.
 *
 * @param source Source registry entry.
 * @param html Fetched page markup.
 * @returns Records plus anything that could not be used.
 */
export async function extractNewBeginnings(
  source: SourceConfig,
  html: string,
): Promise<ExtractionResult> {
  if (!source.brief) throw new Error(`source ${source.id} has no brief`);

  const brief = readFileSync(source.brief, "utf8");
  const result = await extractWithAgent({
    source,
    brief,
    document: toText(html),
  });

  const records: ExtractedRecord[] = [];
  const skipped: SkippedRow[] = [...result.skipped];

  for (const record of result.records) {
    if (isChangesProgramme(record.title)) {
      skipped.push({
        sourceRef: record.sourceRef,
        reason: "Sandwell Changes programme, published from the portal",
        detail: record.title,
      });
      continue;
    }

    records.push({
      ...record,
      description: singleLine(record.description),
      ...(record.price
        ? { price: { ...record.price, label: singleLine(record.price.label) } }
        : {}),
    });
  }

  return { records, skipped, ...(result.usage ? { usage: result.usage } : {}) };
}
