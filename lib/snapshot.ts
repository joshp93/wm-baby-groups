import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ListingSchema, type Listing } from "./schema";

/** Written by `npm run snapshot`. Ignored by git: it can hold contact details. */
const GENERATED_PATH = "data/listings.json";

/** Committed fixture, used when no snapshot has been generated. */
const FIXTURE_PATH = "data/demo-listings.json";

/**
 * Loads the listings the site should render.
 *
 * Prefers the generated snapshot and falls back to the committed fixture, so a
 * fresh clone builds without running the pipeline. Server-side only: called
 * from the page at build time and from the KML route at request time.
 *
 * @returns Validated listings.
 * @throws When neither file exists or the JSON does not match the schema.
 */
export function loadListings(): Listing[] {
  const relative = existsSync(join(process.cwd(), GENERATED_PATH))
    ? GENERATED_PATH
    : FIXTURE_PATH;

  const raw = readFileSync(join(process.cwd(), relative), "utf8");
  return ListingSchema.array().parse(JSON.parse(raw));
}

/**
 * Reports which file the site will render from.
 *
 * @returns The relative path of the active snapshot.
 */
export function activeSnapshotPath(): string {
  return existsSync(join(process.cwd(), GENERATED_PATH))
    ? GENERATED_PATH
    : FIXTURE_PATH;
}
