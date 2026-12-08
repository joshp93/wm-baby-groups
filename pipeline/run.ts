import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ListingSchema, type Borough, type Listing } from "../lib/schema";
import { agentConfigFromEnv, extractWithAgent } from "./agent";
import { extractBirminghamForwardSteps } from "./extract/birmingham";
import type { ExtractedRecord, SkippedRow } from "./extract/types";
import { fetchDocument, type FetchedDocument } from "./fetch";
import { geocodePostcode, type GeoResult } from "./geocode";
import { idFromSourceRef, listingIdFor } from "./identity";
import { boroughFromDistrict, decidePublication } from "./publication";
import { buildSchedule } from "./schedule-build";
import { getSource, SOURCES, type SourceConfig } from "./sources";
import { tagListing } from "./tagging";

interface CliOptions {
  source: string;
  fresh: boolean;
  limit: number | null;
  extractor: "default" | "deterministic" | "agent";
}

interface RunReport {
  sourceId: string;
  generatedAt: string;
  document: {
    url: string;
    status: number;
    bytes: number;
    fromCache: boolean;
    sha256: string;
  };
  counts: {
    extracted: number;
    published: number;
    needsReview: number;
    flagged: number;
    rejected: number;
    skipped: number;
    duplicates: number;
  };
  reviewReasons: Record<string, number>;
  flagReasons: Record<string, number>;
  skippedRows: SkippedRow[];
}

/**
 * Reads `--key=value` arguments.
 *
 * @param argv Arguments after the script name.
 * @returns Parsed options.
 */
function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    source: "birmingham-forward-steps",
    fresh: false,
    limit: null,
    extractor: "default",
  };

  for (const argument of argv) {
    if (argument === "--fresh") options.fresh = true;
    else if (argument.startsWith("--source=")) {
      options.source = argument.slice("--source=".length);
    } else if (argument.startsWith("--limit=")) {
      options.limit = Number(argument.slice("--limit=".length));
    } else if (argument.startsWith("--extractor=")) {
      const value = argument.slice("--extractor=".length);
      if (value === "deterministic" || value === "agent") options.extractor = value;
    } else if (argument === "--list") {
      for (const source of Object.values(SOURCES)) {
        console.log(`${source.id} [${source.type}] enabled=${source.enabled}`);
      }
      process.exit(0);
    }
  }

  return options;
}

/**
 * Counts occurrences of each reason.
 *
 * @param target Mutable counter.
 * @param reasons Reasons to tally.
 */
function tally(target: Record<string, number>, reasons: string[]): void {
  for (const reason of reasons) {
    target[reason] = (target[reason] ?? 0) + 1;
  }
}

/**
 * Runs the extractor configured for a source.
 *
 * @param source Source registry entry.
 * @param html Fetched document body.
 * @param options CLI options.
 * @returns Extracted records and skipped rows.
 */
async function extract(
  source: SourceConfig,
  html: string,
  options: CliOptions,
): Promise<{ records: ExtractedRecord[]; skipped: SkippedRow[] }> {
  const mode =
    options.extractor === "default" ? source.extractor : options.extractor;

  if (mode === "agent") {
    if (!agentConfigFromEnv()) {
      throw new Error(
        `source ${source.id} needs the agent extractor: set WM_AGENT_API_KEY and WM_AGENT_MODEL`,
      );
    }

    const brief = readFileSync(source.brief!, "utf8");
    return extractWithAgent({ source, brief, document: html });
  }

  if (source.extractor === "birmingham-forward-steps") {
    return extractBirminghamForwardSteps(html);
  }

  throw new Error(`no deterministic extractor for ${source.id}`);
}

/**
 * Resolves a postcode once per run.
 *
 * @param postcode Normalised postcode.
 * @param cache Run-level cache and the caller's geocoder.
 * @returns Geo result or null.
 */
async function resolvePostcode(
  postcode: string,
  cache: Map<string, GeoResult | null>,
): Promise<GeoResult | null> {
  if (cache.has(postcode)) return cache.get(postcode) ?? null;

  const result = await geocodePostcode(postcode);
  cache.set(postcode, result);
  if (!result) await new Promise((resolve) => setTimeout(resolve, 150));
  return result;
}

/**
 * Builds a published record from an extracted one.
 *
 * @param record Extracted record.
 * @param source Source it came from.
 * @param geo Geocoded postcode.
 * @param borough Borough confirmed from the geocoder or the source.
 * @returns A listing plus the reasons behind its status.
 */
function buildListing(
  record: ExtractedRecord,
  source: SourceConfig,
  geo: GeoResult,
  borough: Borough,
): { listing: Listing; reviewReasons: string[]; flagReasons: string[] } | null {
  const schedule = record.schedule
    ? buildSchedule({
        days: record.schedule.days,
        start: record.schedule.start,
        end: record.schedule.end,
        termTimeOnly: record.termTimeOnly,
      })
    : null;

  const listing: Listing = {
    id:
      schedule && record.schedule
        ? listingIdFor({
            venueName: record.venueName,
            postcode: record.postcode ?? geo.district,
            title: record.title,
            days: record.schedule.days,
            start: record.schedule.start,
          })
        : idFromSourceRef(record.sourceRef),
    kind: "session",
    title: record.title,
    description: record.description,
    schedule,
    venue: {
      name: record.venueName,
      addressLines: record.addressLines,
      postcode: record.postcode ?? "",
      borough,
      lat: geo.lat,
      lng: geo.lng,
    },
    price: { label: "Not stated", isFree: false },
    sourceUrl: source.url,
    sourceName: source.name,
    ...(record.contact ? { contact: record.contact } : {}),
    tags: tagListing({
      title: record.title,
      description: record.description,
      category: record.category,
      termTimeOnly: record.termTimeOnly,
    }),
    ages: record.ages,
    status: "needs_review",
    locationPrecision: record.addressLines.length > 0 ? "address" : "postcode",
    lastVerifiedAt: new Date().toISOString().slice(0, 10),
  };

  const validated = ListingSchema.safeParse(listing);
  const decision = decidePublication({
    hasSchedule: Boolean(schedule),
    geo,
    availability: "public",
    schemaValid: validated.success,
    locationPrecision: listing.locationPrecision ?? "postcode",
    hasAgeRange: Boolean(record.ages),
    extractorReview: record.needsReview ? record.reviewReasons : [],
  });

  if (!validated.success) return null;

  return {
    listing: {
      ...validated.data,
      status: decision.status,
      flagged: decision.flagged,
      ...(decision.flagReasons.length > 0
        ? { flagReasons: decision.flagReasons }
        : {}),
    },
    reviewReasons: decision.reviewReasons,
    flagReasons: decision.flagReasons,
  };
}

/**
 * Runs one source through fetch, extract, geocode and the publication gate.
 *
 * @returns The generated listings and a report.
 */
async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const source = getSource(options.source);

  if (!source) {
    console.error(`unknown source: ${options.source}`);
    process.exit(1);
  }

  console.log(`source      ${source.id} (${source.type})`);
  const document: FetchedDocument = await fetchDocument(source.url, {
    maxAgeMs: options.fresh ? 0 : undefined,
  });
  console.log(
    `document    ${document.status} ${Math.round(document.bytes / 1024)}kb ` +
      `${document.fromCache ? "(cache)" : "(fetched)"} ${document.sha256.slice(0, 8)}`,
  );

  const extraction = await extract(source, document.body, options);
  const records = options.limit
    ? extraction.records.slice(0, options.limit)
    : extraction.records;

  const postcodeCache = new Map<string, GeoResult | null>();
  const listings = new Map<string, Listing>();
  const report: RunReport = {
    sourceId: source.id,
    generatedAt: new Date().toISOString(),
    document: {
      url: document.url,
      status: document.status,
      bytes: document.bytes,
      fromCache: document.fromCache,
      sha256: document.sha256,
    },
    counts: {
      extracted: records.length,
      published: 0,
      needsReview: 0,
      flagged: 0,
      rejected: 0,
      skipped: extraction.skipped.length,
      duplicates: 0,
    },
    reviewReasons: {},
    flagReasons: {},
    skippedRows: extraction.skipped,
  };

  for (const record of records) {
    if (!record.postcode) {
      report.counts.skipped += 1;
      report.skippedRows.push({
        sourceRef: record.sourceRef,
        reason: "no postcode",
        detail: record.venueName,
      });
      continue;
    }

    const geo = await resolvePostcode(record.postcode, postcodeCache);
    if (!geo) {
      report.counts.skipped += 1;
      report.skippedRows.push({
        sourceRef: record.sourceRef,
        reason: "postcode did not resolve",
        detail: record.postcode,
      });
      continue;
    }

    const borough = boroughFromDistrict(geo.district) ?? source.borough;
    if (!borough) {
      report.counts.skipped += 1;
      report.skippedRows.push({
        sourceRef: record.sourceRef,
        reason: "could not determine borough",
        detail: geo.district,
      });
      continue;
    }

    const built = buildListing(record, source, geo, borough);
    if (!built) {
      report.counts.rejected += 1;
      continue;
    }

    if (listings.has(built.listing.id)) {
      report.counts.duplicates += 1;
      continue;
    }

    listings.set(built.listing.id, built.listing);

    if (built.listing.status === "published") {
      report.counts.published += 1;
      if (built.listing.flagged) report.counts.flagged += 1;
    } else {
      report.counts.needsReview += 1;
    }

    tally(report.reviewReasons, built.reviewReasons);
    tally(report.flagReasons, built.flagReasons);
  }

  const outputDirectory = "data/generated";
  mkdirSync(outputDirectory, { recursive: true });
  const listingsFile = join(outputDirectory, `${source.id}.json`);
  const reportFile = join(outputDirectory, `${source.id}.report.json`);

  writeFileSync(
    listingsFile,
    JSON.stringify(
      {
        generatedAt: report.generatedAt,
        sourceId: source.id,
        listings: [...listings.values()],
      },
      null,
      2,
    ),
  );
  writeFileSync(reportFile, JSON.stringify(report, null, 2));

  console.log(
    `records     ${report.counts.extracted} extracted, ` +
      `${report.counts.published} published (${report.counts.flagged} flagged), ` +
      `${report.counts.needsReview} needs review, ` +
      `${report.counts.skipped} skipped, ${report.counts.duplicates} duplicates`,
  );

  for (const [reason, count] of Object.entries(report.reviewReasons)) {
    console.log(`  review    ${count} × ${reason}`);
  }
  for (const [reason, count] of Object.entries(report.flagReasons)) {
    console.log(`  flag      ${count} × ${reason}`);
  }
  for (const skipped of report.skippedRows.slice(0, 5)) {
    console.log(`  skipped   ${skipped.reason}: ${skipped.detail}`);
  }
  console.log(`written     ${listingsFile}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
