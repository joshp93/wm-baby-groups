import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ListingSchema, type Borough, type Listing } from "../lib/schema";
import { agentConfigFromEnv, extractWithAgent } from "./agent";
import { extractWithBrowserAgent } from "./agent-browser";
import { loadEnvFile } from "./env";
import { extractBirminghamForwardSteps } from "./extract/birmingham";
import { extractImageFlyerSource } from "./extract/image-flyer";
import { extractNewBeginnings } from "./extract/new-beginnings";
import { extractSandwellChanges } from "./extract/sandwell-changes";
import type { ExtractedRecord, ExtractionResult, SkippedRow } from "./extract/types";
import { fetchDocument, type FetchedDocument } from "./fetch";
import { geocodePostcode, type GeoResult } from "./geocode";
import { idFromSourceRef, listingIdFor } from "./identity";
import { isSignificantDrop } from "./anomaly";
import { boroughFromDistrict, decidePublication } from "./publication";
import { buildMonthlySchedule, buildOneOffSchedule, buildSchedule } from "../lib/schedule-build";
import { priceFor } from "./price";
import { estimateCostUsd } from "./pricing";
import { consolidateRecords } from "./consolidate";
import { EXIT_PERMANENT, isPermanent } from "./errors";
import type { SourceConfig } from "./sources";
import { loadSource, loadSources } from "./source-store";
import { createStore, resolveStoreConfig } from "./store";
import { markMissing, mergeListing } from "./store/merge";
import type { RunDiff } from "./store/types";
import { tagListing } from "./tagging";

interface CliOptions {
  source: string;
  fresh: boolean;
  limit: number | null;
  extractor: "default" | "deterministic" | "agent";
  pages: number | null;
  store?: string;
  storeFile?: string;
  project?: string;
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
    pages: null,
    extractor: "default",
  };

  for (const argument of argv) {
    if (argument === "--fresh") options.fresh = true;
    else if (argument.startsWith("--source=")) {
      options.source = argument.slice("--source=".length);
    } else if (argument.startsWith("--limit=")) {
      options.limit = Number(argument.slice("--limit=".length));
    } else if (argument.startsWith("--pages=")) {
      options.pages = Number(argument.slice("--pages=".length));
    } else if (argument.startsWith("--extractor=")) {
      const value = argument.slice("--extractor=".length);
      if (value === "deterministic" || value === "agent") options.extractor = value;
    } else if (argument.startsWith("--store=")) {
      options.store = argument.slice("--store=".length);
    } else if (argument.startsWith("--store-file=")) {
      options.storeFile = argument.slice("--store-file=".length);
    } else if (argument.startsWith("--project=")) {
      options.project = argument.slice("--project=".length);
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
): Promise<ExtractionResult> {
  const mode =
    options.extractor === "default" ? source.extractor : options.extractor;

  if (source.extractor === "browser-agent") {
    return extractWithBrowserAgent({ source });
  }

  if (source.extractor === "sandwell-changes") {
    return extractSandwellChanges(source, {
      ...(options.pages ? { maxRows: options.pages } : {}),
    });
  }

  if (source.extractor === "newbeginnings-community") {
    return extractNewBeginnings(source, html);
  }

  if (mode === "agent") {
    if (!agentConfigFromEnv()) {
      throw new Error(
        `source ${source.id} needs the agent extractor: set WM_AGENT_API_KEY and WM_AGENT_MODEL`,
      );
    }

    if (source.type === "image-flyer") {
      return extractImageFlyerSource(source, {
        ...(options.pages ? { maxPages: options.pages } : {}),
      });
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
 * @param cache Run-level cache.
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
 * @returns A listing plus the reasons behind its status, or null when invalid.
 */
/**
 * Length of a slot in minutes.
 *
 * @param slot Start and end times, if known.
 * @returns Duration in minutes, or undefined when the end is unknown.
 */
function durationOf(
  slot: { start: string; end?: string } | undefined,
): number | undefined {
  if (!slot?.end) return undefined;
  const minutes = (value: string) => {
    const [hours, mins] = value.split(":").map(Number);
    return hours * 60 + mins;
  };
  const duration = minutes(slot.end) - minutes(slot.start);
  return duration > 0 ? duration : undefined;
}

/** The directory stops at four years, so extracted ranges are capped there. */
const MAX_AGE_MONTHS = 48;

/**
 * Caps an age range at the directory's four-year ceiling.
 *
 * @param ages Extracted range, or null.
 * @returns The capped range, or null.
 */
function clampAges(
  ages: { minMonths: number; maxMonths: number } | null,
): { minMonths: number; maxMonths: number } | null {
  if (!ages) return null;

  const maxMonths = Math.min(ages.maxMonths, MAX_AGE_MONTHS);
  return { minMonths: Math.min(ages.minMonths, maxMonths), maxMonths };
}

function buildListing(
  record: ExtractedRecord,
  source: SourceConfig,
  geo: GeoResult,
  borough: Borough,
): { listing: Listing; reviewReasons: string[]; flagReasons: string[] } | null {
  const firstSlot =
    record.schedule?.slotsByDay?.[record.schedule?.days[0] ?? ""]?.[0] ??
    record.schedule?.slots?.[0];

  const monthly = record.schedule?.monthly;
  const schedule = record.schedule?.oneOff
    ? buildOneOffSchedule(record.schedule.oneOff, durationOf(firstSlot))
    : monthly && firstSlot
      ? buildMonthlySchedule({
          start: firstSlot.start,
          ...(firstSlot.end ? { end: firstSlot.end } : {}),
          ...(monthly.nth ? { nth: monthly.nth } : {}),
          ...(monthly.weekday ? { weekday: monthly.weekday } : {}),
          ...(monthly.day ? { day: monthly.day } : {}),
          termTimeOnly: record.termTimeOnly,
        })
      : record.schedule
        ? buildSchedule({
            days: record.schedule.days,
            ...(record.schedule.slots ? { slots: record.schedule.slots } : {}),
            ...(record.schedule.slotsByDay
              ? { slotsByDay: record.schedule.slotsByDay }
              : {}),
            termTimeOnly: record.termTimeOnly,
          })
        : null;

  const price = priceFor(record.price);
  const ages = clampAges(record.ages);

  const listing: Listing = {
    id:
      schedule && record.schedule && firstSlot
        ? listingIdFor({
            venueName: record.venueName,
            postcode: record.postcode ?? geo.district,
            title: record.title,
            days: record.schedule.days,
            start: firstSlot.start,
            ...(record.schedule.oneOff
              ? { date: record.schedule.oneOff.slice(0, 10) }
              : {}),
            ...(monthly && schedule?.rrule ? { recurrence: schedule.rrule } : {}),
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
    price,
    sourceUrl: source.url,
    sourceName: source.name,
    ...(record.contact ? { contact: record.contact } : {}),
    ...(record.bookingUrl ? { bookingUrl: record.bookingUrl } : {}),
    tags: tagListing({
      title: record.title,
      description: record.description,
      category: record.category,
      termTimeOnly: record.termTimeOnly,
      isFree: price.isFree,
      bookingUrl: record.bookingUrl,
    }),
    ages,
    status: "needs_review",
    locationPrecision: record.addressLines.length > 0 ? "address" : "postcode",
    lastVerifiedAt: new Date().toISOString().slice(0, 10),
  };

  const validated = ListingSchema.safeParse(listing);
  if (!validated.success) return null;

  const decision = decidePublication({
    hasSchedule: Boolean(schedule),
    hasContact: Boolean(record.contact?.phone || record.contact?.email),
    geo,
    availability: "public",
    schemaValid: true,
    locationPrecision: listing.locationPrecision ?? "postcode",
    hasAgeRange: Boolean(ages),
    extractorReview: record.needsReview ? record.reviewReasons : [],
  });

  return {
    listing: {
      ...validated.data,
      status: decision.status,
      flagged: decision.flagged,
      ...(decision.flagReasons.length > 0
        ? { flagReasons: decision.flagReasons }
        : {}),
      ...(decision.reviewReasons.length > 0
        ? { reviewReasons: decision.reviewReasons }
        : {}),
    },
    reviewReasons: decision.reviewReasons,
    flagReasons: decision.flagReasons,
  };
}

/**
 * Runs one source through fetch, extract, geocode, the publication gate and
 * the store, then reports what changed since the previous run.
 */
async function main(): Promise<void> {
  loadEnvFile();
  const options = parseArgs(process.argv.slice(2));
  const storeConfig = resolveStoreConfig(options);

  if (process.argv.includes("--list")) {
    const sources = await loadSources(storeConfig.projectId);
    for (const source of sources) {
      console.log(
        `${source.id.padEnd(34)} enabled=${String(source.enabled).padEnd(6)} ${source.extractor.padEnd(22)} ${source.url}`,
      );
    }
    return;
  }

  // Built before the source lookup can touch Firestore: the store owns the
  // settings call, and Firestore only accepts it once.
  const store = createStore(storeConfig);
  const source = await loadSource(storeConfig.projectId, options.source);

  if (!source) {
    console.error(`failed: unknown source: ${options.source}`);
    process.exit(EXIT_PERMANENT);
  }
  const startedAt = new Date().toISOString();
  const runId = `${source.id}-${startedAt.replace(/[:.]/g, "-")}`;

  console.log(`source      ${source.id} (${source.type})`);
  const document: FetchedDocument = await fetchDocument(source.url, {
    maxAgeMs: options.fresh ? 0 : undefined,
  });
  console.log(
    `document    ${document.status} ${Math.round(document.bytes / 1024)}kb ` +
      `${document.fromCache ? "(cache)" : "(fetched)"} ${document.sha256.slice(0, 8)}`,
  );

  // An error page is not a source with no sessions; there is nothing to read
  // and nothing to publish, so the source is skipped rather than failed.
  if (document.status >= 400) {
    console.log(`source      unavailable: HTTP ${document.status}, skipped`);
    return;
  }

  const extraction = await extract(source, document.body, options);
  const agentDriven =
    source.extractor === "browser-agent" || source.extractor === "agent";
  const consolidated = agentDriven
    ? consolidateRecords(extraction.records)
    : extraction.records;
  const records = options.limit
    ? consolidated.slice(0, options.limit)
    : consolidated;

  const previous = new Map(
    (await store.listBySource(source.id)).map((record) => [record.id, record]),
  );

  const postcodeCache = new Map<string, GeoResult | null>();
  const seen = new Set<string>();
  const reviewReasons: Record<string, number> = {};
  const flagReasons: Record<string, number> = {};
  const added: string[] = [];
  const changed: Array<{ id: string; fields: string[] }> = [];
  let unchanged = 0;
  let duplicates = 0;
  let rejected = 0;
  let published = 0;
  let needsReview = 0;
  let flagged = 0;

  for (const record of records) {
    if (!record.postcode) {
      extraction.skipped.push({
        sourceRef: record.sourceRef,
        reason: "no postcode",
        detail: record.venueName,
      });
      continue;
    }

    const geo = await resolvePostcode(record.postcode, postcodeCache);
    if (!geo) {
      extraction.skipped.push({
        sourceRef: record.sourceRef,
        reason: "postcode did not resolve",
        detail: record.postcode,
      });
      continue;
    }

    const borough = boroughFromDistrict(geo.district) ?? source.borough;
    if (!borough) {
      extraction.skipped.push({
        sourceRef: record.sourceRef,
        reason: "could not determine borough",
        detail: geo.district,
      });
      continue;
    }

    const built = buildListing(record, source, geo, borough);
    if (!built) {
      rejected += 1;
      continue;
    }

    if (seen.has(built.listing.id)) {
      duplicates += 1;
      continue;
    }

    const merged = mergeListing({
      existing: previous.get(built.listing.id) ?? null,
      incoming: built.listing,
      sourceId: source.id,
      runId,
      now: startedAt,
    });

    await store.put(merged.stored);
    seen.add(built.listing.id);

    if (merged.change === "added") added.push(built.listing.id);
    else if (merged.change === "changed") {
      changed.push({ id: built.listing.id, fields: merged.fields });
    } else unchanged += 1;

    const status = merged.stored.listing.status;
    if (status === "published") published += 1;
    if (status === "needs_review") needsReview += 1;
    if (status === "rejected") rejected += 1;
    if (merged.stored.listing.flagged) flagged += 1;

    tally(reviewReasons, built.reviewReasons);
    tally(flagReasons, built.flagReasons);
  }

  const missing: string[] = [];
  const expired: string[] = [];

  if (!options.limit) {
    for (const [id, stored] of previous) {
      if (seen.has(id)) continue;
      const result = markMissing(stored, runId, startedAt);
      await store.put(result.stored);
      missing.push(id);
      if (result.justExpired) expired.push(id);
    }
  }

  // Compare against this source's previous run, not whatever ran last.
  const previousRun = (await store.listRuns(50)).find(
    (run) => run.sourceId === source.id,
  );
  // A section with no rows is legitimate between programmes, so it must not
  // trip the drop guard; a page with rows that yielded nothing still should.
  const nothingListed =
    extraction.records.length === 0 && extraction.skipped.length === 0;
  const droppedToNothing =
    nothingListed && (previousRun?.counts.published ?? 0) > 0;
  // Probe runs are deliberately partial, so a small count is expected.
  const anomalous =
    !options.limit &&
    !options.pages &&
    !nothingListed &&
    isSignificantDrop(previousRun?.counts.published ?? 0, published);

  const costUsd = extraction.usage
    ? estimateCostUsd(extraction.usage)
    : undefined;

  const diff: RunDiff = {
    runId,
    sourceId: source.id,
    sourceName: source.name,
    generatedAt: startedAt,
    ...(process.env.CLOUD_RUN_EXECUTION
      ? { execution: process.env.CLOUD_RUN_EXECUTION }
      : {}),
    documentHash: document.sha256,
    added,
    changed,
    missing,
    expired,
    unchanged,
    counts: {
      seen: seen.size,
      published,
      needsReview,
      flagged,
      rejected,
    },
    ...(extraction.usage
      ? {
          usage: extraction.usage,
          costUsd,
        }
      : {}),
    durationMs: Date.now() - Date.parse(startedAt),
  };

  await store.saveRun(diff);

  const outputDirectory = "data/generated";
  mkdirSync(outputDirectory, { recursive: true });
  const reportFile = join(outputDirectory, `${source.id}.report.json`);
  writeFileSync(
    reportFile,
    JSON.stringify(
      { diff, document: { url: document.url, status: document.status }, skipped: extraction.skipped, reviewReasons, flagReasons },
      null,
      2,
    ),
  );

  console.log(
    `records     ${records.length} extracted, ${published} published ` +
      `(${flagged} flagged), ${needsReview} needs review, ` +
      `${extraction.skipped.length} skipped, ${duplicates} duplicates`,
  );
  console.log(
    `store       ${storeConfig.kind} ${storeConfig.kind === "file" ? storeConfig.filePath : storeConfig.projectId}`,
  );
  console.log(
    `diff        +${added.length} added, ~${changed.length} changed, ` +
      `-${missing.length} missing, ${expired.length} expired, ${unchanged} unchanged`,
  );

  if (extraction.usage && typeof costUsd === "number") {
    console.log(
      `cost        $${costUsd.toFixed(4)} ` +
        `(${extraction.usage.promptTokens} in / ${extraction.usage.completionTokens} out)`,
    );
  }

  if (typeof diff.durationMs === "number") {
    console.log(`took        ${(diff.durationMs / 1000).toFixed(1)}s`);
  }

  if (options.limit) {
    console.log("            --limit set: skipped the missing/expiry pass");
  }

  if (nothingListed) {
    console.log("            nothing listed this run: anomaly check skipped");
  }
  if (droppedToNothing) {
    console.log(
      `            anomaly: nothing listed this run (previous published ${previousRun?.counts.published})`,
    );
  }

  for (const [reason, count] of Object.entries(reviewReasons)) {
    console.log(`  review    ${count} × ${reason}`);
  }
  for (const [reason, count] of Object.entries(flagReasons)) {
    console.log(`  flag      ${count} × ${reason}`);
  }
  for (const skipped of extraction.skipped.slice(0, 5)) {
    console.log(`  skipped   ${skipped.reason}: ${skipped.detail}`);
  }
  console.log(`report      ${reportFile}`);

  if (anomalous) {
    console.error(
      `anomaly: published count fell from ${previousRun?.counts.published} to ${published}`,
    );
    process.exitCode = EXIT_PERMANENT;
  }
}

main().catch((error: unknown) => {
  const message = (error instanceof Error ? error.message : String(error))
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
  console.error(`failed: ${message}`);
  process.exitCode = isPermanent(error) ? EXIT_PERMANENT : 1;
});








