import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Listing } from "./schema";
import { parseSnapshot } from "./snapshot-format";

/** Written by `npm run snapshot`. Ignored by git: it can hold contact details. */
const GENERATED_PATH = "data/listings.json";

/** Committed fixture, used when no snapshot has been generated. */
const FIXTURE_PATH = "data/demo-listings.json";

/**
 * Loads the listings from disk, for builds and the KML script.
 *
 * The website itself no longer calls this: it fetches the published snapshot at
 * runtime so data can change without a rebuild.
 *
 * @returns Validated listings.
 * @throws When neither file exists or the JSON does not match the schema.
 */
export function loadListings(): Listing[] {
  const relative = existsSync(join(process.cwd(), GENERATED_PATH))
    ? GENERATED_PATH
    : FIXTURE_PATH;

  return parseSnapshot(JSON.parse(readFileSync(join(process.cwd(), relative), "utf8")));
}

/**
 * Reports which file the local build will read from.
 *
 * @returns The relative path of the active snapshot.
 */
export function activeSnapshotPath(): string {
  return existsSync(join(process.cwd(), GENERATED_PATH))
    ? GENERATED_PATH
    : FIXTURE_PATH;
}
