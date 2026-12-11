import { readFileSync } from "node:fs";
import { extractWithAgent } from "../agent";
import { fetchDocument } from "../fetch";
import { toText } from "../html";
import type { SourceConfig } from "../sources";
import type { ExtractionResult, ExtractedRecord, SkippedRow } from "./types";

const SERVICE_PATTERN = /href="([^"]*\/services\/\d+-[^"#?]+)"/g;
const IMAGE_PATTERN = /(?:src|href)="([^"]*\/upload\/[^"]+\.(?:jpe?g|png))"/gi;
const PAGINATION_PATTERN = /href="([^"]*\/services\/\?page=\d+)"/g;

const MAX_SERVICE_PAGES = 20;
const MAX_LISTING_PAGES = 5;

/**
 * Extracts absolute links to service pages from the index.
 *
 * @param html Index markup.
 * @param origin Site origin, e.g. `https://www.sandwellfamilyhubs.com`.
 * @returns Unique absolute URLs.
 */
export function parseServiceLinks(html: string, origin: string): string[] {
  const paths = [...html.matchAll(SERVICE_PATTERN)].map((match) => match[1]);
  return [...new Set(paths.map((path) => new URL(path, origin).href))];
}

/**
 * Extracts pagination links from the index.
 *
 * @param html Index markup.
 * @param origin Site origin.
 * @returns Unique absolute pagination URLs, excluding the current page.
 */
export function parsePagination(html: string, origin: string): string[] {
  const paths = [...html.matchAll(PAGINATION_PATTERN)].map((match) => match[1]);
  return [...new Set(paths.map((path) => new URL(path, origin).href))];
}

/**
 * Extracts the images that could be a timetable, skipping chrome and banners.
 *
 * @param html Service page markup.
 * @param origin Site origin.
 * @returns Unique absolute image URLs.
 */
export function parseFlyerImages(html: string, origin: string): string[] {
  const found = [...html.matchAll(IMAGE_PATTERN)]
    .map((match) => match[1])
    .filter((src) => !/\/(icons|img)\//i.test(src))
    .filter((src) => !/logo|banner|favicon/i.test(src));

  return [...new Set(found)].map((src) => new URL(src, origin).href);
}

/**
 * Extracts listings from a source whose schedules live in images.
 *
 * Walks the service index (and its pages), then sends each service page's text
 * plus its timetable image(s) to the agent with the source brief.
 *
 * @param source Source registry entry.
 * @returns Records plus anything that could not be used.
 */
export async function extractImageFlyerSource(
  source: SourceConfig,
  options: { maxPages?: number } = {},
): Promise<ExtractionResult> {
  if (!source.brief) throw new Error(`source ${source.id} has no brief`);

  const brief = readFileSync(source.brief, "utf8");
  const origin = new URL(source.url).origin;

  const index = await fetchDocument(source.url);
  const queue = [
    ...parseServiceLinks(index.body, origin),
    ...parsePagination(index.body, origin),
  ];
  const seenPages = new Set<string>([source.url]);
  const servicePages = new Set<string>(parseServiceLinks(index.body, origin));

  while (queue.length > 0 && servicePages.size < MAX_SERVICE_PAGES) {
    const next = queue.shift();
    if (!next || seenPages.has(next)) continue;
    seenPages.add(next);

    const listing = await fetchDocument(next);
    for (const link of parseServiceLinks(listing.body, origin)) {
      servicePages.add(link);
    }
    for (const link of parsePagination(listing.body, origin)) {
      if (!seenPages.has(link)) queue.push(link);
    }

    if (seenPages.size >= MAX_LISTING_PAGES) break;
  }

  const maxPages = Math.min(options.maxPages ?? MAX_SERVICE_PAGES, MAX_SERVICE_PAGES);
  const records: ExtractedRecord[] = [];
  const skipped: SkippedRow[] = [];

  for (const page of [...servicePages].slice(0, maxPages)) {
    const service = await fetchDocument(page);
    const images = parseFlyerImages(service.body, origin);

    if (images.length === 0) {
      skipped.push({
        sourceRef: page,
        reason: "no timetable image",
        detail: page,
      });
      continue;
    }

    let result: ExtractionResult;
    try {
      result = await extractWithAgent({
        source,
        brief,
        document: toText(service.body),
        images,
      });
    } catch (error) {
      skipped.push({
        sourceRef: page,
        reason: "agent failed",
        detail: error instanceof Error ? error.message.slice(0, 300) : String(error),
      });
      continue;
    }

    console.log(`  page ${page}: ${result.records.length} record(s)`);

    for (const record of result.records) {
      records.push({
        ...record,
        contact: undefined,
        sourceRef: `${page}#${record.sourceRef}`,
        evidence: { ...record.evidence, page },
      });
    }
  }

  return { records, skipped };
}




