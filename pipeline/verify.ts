import { USER_AGENT } from "./config";
import { geocodePostcode, type GeoResult } from "./geocode";
import { createStore, resolveStoreConfig } from "./store";
import type { VerificationSummary } from "./store/types";
import {
  applyVerification,
  distanceMeters,
  type VerificationChecks,
} from "./verify-logic";

const COORDINATE_TOLERANCE_M = 500;
const REQUEST_TIMEOUT_MS = 20_000;

interface Options {
  store?: string;
  storeFile?: string;
  project?: string;
  limit: number | null;
  dryRun: boolean;
}

/**
 * Reads `--key=value` arguments.
 *
 * @param argv Arguments after the script name.
 * @returns Parsed options.
 */
function parseArgs(argv: string[]): Options {
  const options: Options = { limit: null, dryRun: false };
  const values: Record<string, string> = {};

  for (const argument of argv) {
    if (argument === "--dry-run") {
      options.dryRun = true;
      continue;
    }
    if (!argument.startsWith("--")) continue;
    const [key, ...rest] = argument.slice(2).split("=");
    values[key] = rest.join("=");
  }

  options.store = values.store;
  options.storeFile = values.storeFile;
  options.project = values.project;
  options.limit = values.limit === undefined ? null : Number(values.limit);

  return options;
}

/**
 * Checks whether a URL still responds, at most once per run.
 *
 * @param url URL to check.
 * @param cache Results already collected this run.
 * @returns True when the server answers with a non-error status.
 */
async function checkUrl(
  url: string,
  cache: Map<string, boolean>,
): Promise<boolean> {
  const cached = cache.get(url);
  if (cached !== undefined) return cached;

  let reachable = false;
  try {
    const response = await fetch(url, {
      headers: { "user-agent": USER_AGENT },
      redirect: "follow",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    await response.body?.cancel();
    reachable = response.status < 400;
  } catch {
    reachable = false;
  }

  cache.set(url, reachable);
  return reachable;
}

/**
 * Re-resolves a postcode and compares it with the stored coordinates.
 *
 * @param postcode Normalised postcode.
 * @param stored Coordinates on the record.
 * @param cache Geocoding results already collected this run.
 * @returns Whether the postcode resolves, and whether the point still matches.
 */
async function checkPostcode(
  postcode: string,
  stored: { lat: number; lng: number },
  cache: Map<string, GeoResult | null>,
): Promise<{ resolves: boolean | null; matches: boolean | null }> {
  if (!postcode) return { resolves: null, matches: null };

  let geo = cache.get(postcode);
  if (geo === undefined) {
    geo = await geocodePostcode(postcode);
    cache.set(postcode, geo);
  }

  if (!geo) return { resolves: false, matches: false };
  return {
    resolves: true,
    matches: distanceMeters(stored, geo) <= COORDINATE_TOLERANCE_M,
  };
}

/**
 * Re-checks every published record against its source and postcode.
 */
async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const config = resolveStoreConfig(options);
  const store = createStore(config);

  const records = (await store.listAll()).filter(
    (record) => record.listing.status === "published",
  );
  const targets = options.limit ? records.slice(0, options.limit) : records;

  const now = new Date().toISOString();
  const runId = `verify-${now.replace(/[:.]/g, "-")}`;
  const urlCache = new Map<string, boolean>();
  const postcodeCache = new Map<string, GeoResult | null>();

  const counts = { checked: 0, verified: 0, flagged: 0, review: 0, skipped: 0 };

  console.log(`verify      ${targets.length} published records, store ${config.kind}`);

  for (const record of targets) {
    counts.checked += 1;

    const sourceReachable = record.listing.sourceUrl
      ? await checkUrl(record.listing.sourceUrl, urlCache)
      : null;

    const postcode = await checkPostcode(
      record.listing.venue.postcode,
      record.listing.venue,
      postcodeCache,
    );

    const checks: VerificationChecks = {
      sourceReachable,
      postcodeResolves: postcode.resolves,
      coordinatesMatch: postcode.matches,
    };

    const outcome = applyVerification(record, checks, now);
    counts[outcome.status] += 1;

    if (!options.dryRun && outcome.status !== "skipped") {
      await store.put(outcome.stored);
    }

    if (outcome.reasons.length > 0) {
      console.log(
        `  ${outcome.status.padEnd(8)} ${record.listing.title} (${outcome.stored.verifyFailures}): ${outcome.reasons.join(", ")}`,
      );
    }
  }

  const summary: VerificationSummary = {
    runId,
    generatedAt: now,
    ...counts,
  };

  if (!options.dryRun) await store.saveVerification(summary);

  console.log(
    `result      ${counts.verified} verified, ${counts.flagged} flagged, ` +
      `${counts.review} to review, ${counts.skipped} skipped`,
  );
  if (options.dryRun) console.log("            --dry-run: nothing written");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
