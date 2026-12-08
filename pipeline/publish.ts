import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { ListingSchema, type Listing } from "../lib/schema";
import { createStore, resolveStoreConfig } from "./store";

const DEFAULT_OUTPUT = "data/listings.json";

/**
 * Reads `--key=value` arguments.
 *
 * @param argv Arguments after the script name.
 * @returns Parsed flags.
 */
function parseArgs(argv: string[]): {
  out?: string;
  store?: string;
  storeFile?: string;
  project?: string;
} {
  const flags: Record<string, string> = {};

  for (const argument of argv) {
    if (!argument.startsWith("--")) continue;
    const [key, ...rest] = argument.slice(2).split("=");
    flags[key] = rest.join("=");
  }

  return {
    out: flags.out,
    store: flags.store,
    storeFile: flags.storeFile,
    project: flags.project,
  };
}

/**
 * Writes the snapshot the website reads.
 *
 * Rejected records are retained in the store for audit but never published.
 * The snapshot includes needs-review records because the site counts them
 * without showing them.
 *
 * @param listings Records to write.
 * @param output Path to write.
 */
function writeAppSnapshot(listings: Listing[], output: string): void {
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, JSON.stringify(listings, null, 2) + "\n");
}

/**
 * CLI: build the website snapshot from the store.
 */
async function main(): Promise<void> {
  const flags = parseArgs(process.argv.slice(2));
  const config = resolveStoreConfig(flags);
  const store = createStore(config);

  const records = await store.listAll();
  const listings = records
    .map((record) => record.listing)
    .filter(
      (listing) =>
        listing.status === "published" || listing.status === "needs_review",
    )
    .sort(
      (a, b) =>
        a.venue.borough.localeCompare(b.venue.borough) ||
        a.title.localeCompare(b.title) ||
        (a.schedule?.dtstart ?? "").localeCompare(b.schedule?.dtstart ?? ""),
    );

  if (listings.length === 0) {
    console.error(
      "no listings in the store: run `npx tsx pipeline/run.ts --source=...` first",
    );
    process.exit(1);
  }

  const output = flags.out ?? DEFAULT_OUTPUT;
  const validated = ListingSchema.array().parse(listings);
  writeAppSnapshot(validated, output);

  const published = listings.filter((listing) => listing.status === "published");
  const withheld = listings.length - published.length;
  const boroughs = new Set(published.map((listing) => listing.venue.borough));

  console.log(
    `${published.length} published, ${withheld} withheld, ` +
      `${boroughs.size} borough(s), store ${config.kind}`,
  );
  console.log(`written ${output}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
