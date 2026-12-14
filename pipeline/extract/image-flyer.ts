import { readFileSync } from "node:fs";
import { extractWithAgent } from "../agent";
import { fetchDocument } from "../fetch";
import { toText } from "../html";
import type { SourceConfig } from "../sources";
import type { ExtractionResult, ExtractedRecord, SkippedRow, TokenUsage } from "./types";

const SERVICE_PATTERN = /href="([^"]*\/services\/\d+-[^"#?]+)"/g;
const IMAGE_PATTERN = /(?:src|href)="([^"]*\/upload\/[^"]+\.(?:jpe?g|png))"/gi;

const MAX_SERVICE_PAGES = 20;
const MAX_INDEX_FETCHES = 12;
const INDEX_STABLE_FETCHES = 3;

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
 * Lists the service links in a page that are not already known.
 *
 * @param known Links collected so far.
 * @param html Index markup.
 * @param origin Site origin.
 * @returns New absolute URLs.
 */
export function newServiceLinks(
  known: Set<string>,
  html: string,
  origin: string,
): string[] {
  return parseServiceLinks(html, origin).filter((link) => !known.has(link));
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
 * Collects service pages by repeating the index request until the union stops
 * growing.
 *
 * The index returns a random ten of the catalogue on every request and its
 * `page` parameter does not page through it, so one request never shows every
 * service.
 *
 * @param source Source registry entry.
 * @param origin Site origin.
 * @returns Absolute service page URLs.
 */
async function collectServicePages(
  source: SourceConfig,
  origin: string,
): Promise<string[]> {
  const index = await fetchDocument(source.url);
  const pages = new Set(parseServiceLinks(index.body, origin));

  let stable = 0;
  let fetches = 1;

  while (fetches < MAX_INDEX_FETCHES && stable < INDEX_STABLE_FETCHES) {
    const next = await fetchDocument(source.url, { maxAgeMs: 0 });
    fetches += 1;

    const added = newServiceLinks(pages, next.body, origin);
    for (const link of added) pages.add(link);
    stable = added.length === 0 ? stable + 1 : 0;
  }

  console.log(
    `  index       ${pages.size} service page(s) after ${fetches} fetch(es)`,
  );

  return [...pages];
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

  const servicePages = await collectServicePages(source, origin);

  const maxPages = Math.min(options.maxPages ?? MAX_SERVICE_PAGES, MAX_SERVICE_PAGES);
  const records: ExtractedRecord[] = [];
  const skipped: SkippedRow[] = [];
  let usage: TokenUsage | undefined;

  for (const page of servicePages.slice(0, maxPages)) {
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

    if (result.usage) {
      usage = usage
        ? {
            promptTokens: usage.promptTokens + result.usage.promptTokens,
            completionTokens: usage.completionTokens + result.usage.completionTokens,
            cacheHitTokens: usage.cacheHitTokens + result.usage.cacheHitTokens,
            cacheMissTokens: usage.cacheMissTokens + result.usage.cacheMissTokens,
          }
        : result.usage;
    }

    for (const record of result.records) {
      records.push({
        ...record,
        contact: undefined,
        sourceRef: `${page}#${record.sourceRef}`,
        evidence: { ...record.evidence, page },
      });
    }
  }

  return { records, skipped, ...(usage ? { usage } : {}) };
}




