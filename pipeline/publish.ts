import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ListingSchema, type Listing } from "../lib/schema";

const GENERATED_DIR = "data/generated";
const DEFAULT_OUTPUT = "data/listings.json";

/**
 * Reads every generated source snapshot and validates it.
 *
 * @param directory Directory holding `<sourceId>.json` files.
 * @returns Validated listings, deduplicated by id.
 */
export function loadGeneratedListings(
  directory: string = GENERATED_DIR,
): Listing[] {
  if (!existsSync(directory)) return [];

  const files = readdirSync(directory)
    .filter((file) => file.endsWith(".json") && !file.endsWith(".report.json"))
    .sort();

  const byId = new Map<string, Listing>();

  for (const file of files) {
    const payload = JSON.parse(readFileSync(join(directory, file), "utf8")) as {
      listings?: unknown;
    };

    const listings = ListingSchema.array().parse(payload.listings ?? []);
    for (const listing of listings) byId.set(listing.id, listing);
  }

  return [...byId.values()].sort(
    (a, b) =>
      a.venue.borough.localeCompare(b.venue.borough) ||
      a.title.localeCompare(b.title) ||
      (a.schedule?.dtstart ?? "").localeCompare(b.schedule?.dtstart ?? ""),
  );
}

/**
 * Writes the snapshot the website reads.
 *
 * This replaces `data/listings.json` wholesale rather than merging with the
 * demo records: a site showing fictional venues next to real ones would be
 * worse than either alone. `git checkout -- data/listings.json` restores the
 * demo fixture.
 *
 * @param listings Listings to write.
 * @param output Path to write.
 */
export function writeAppSnapshot(
  listings: Listing[],
  output: string = DEFAULT_OUTPUT,
): void {
  writeFileSync(output, JSON.stringify(listings, null, 2) + "\n");
}

/**
 * CLI: build the website snapshot from generated sources.
 */
function main(): void {
  const output = process.argv
    .find((argument) => argument.startsWith("--out="))
    ?.slice("--out=".length);

  const listings = loadGeneratedListings();

  if (listings.length === 0) {
    console.error(
      "no generated listings: run `npx tsx pipeline/run.ts --source=...` first",
    );
    process.exit(1);
  }

  writeAppSnapshot(listings, output);

  const published = listings.filter((listing) => listing.status === "published");
  const boroughs = new Set(published.map((listing) => listing.venue.borough));
  const sources = new Set(listings.map((listing) => listing.sourceName));

  console.log(
    `${published.length} published of ${listings.length} records ` +
      `across ${boroughs.size} boroughs from ${sources.size} sources`,
  );
  console.log(`written ${output ?? DEFAULT_OUTPUT}`);
}

main();
