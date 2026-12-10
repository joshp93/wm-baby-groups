import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { Storage } from "@google-cloud/storage";
import { buildKml } from "../lib/kml";
import { ListingSchema, type Listing } from "../lib/schema";
import { createStore, resolveStoreConfig } from "./store";

const DEFAULT_OUTPUT = "data/listings.json";
const PUBLIC_JSON = "public/listings.json";
const PUBLIC_KML = "public/listings.kml";
const DEFAULT_BUCKET = "wm-baby-groups-data";

interface Flags {
  out?: string;
  store?: string;
  storeFile?: string;
  project?: string;
  upload: boolean;
  bucket?: string;
}

/**
 * Reads `--key=value` arguments.
 *
 * @param argv Arguments after the script name.
 * @returns Parsed flags.
 */
function parseArgs(argv: string[]): Flags {
  const values: Record<string, string> = {};
  let upload = false;

  for (const argument of argv) {
    if (argument === "--upload") {
      upload = true;
      continue;
    }
    if (!argument.startsWith("--")) continue;
    const [key, ...rest] = argument.slice(2).split("=");
    values[key] = rest.join("=");
  }

  return {
    out: values.out,
    store: values.store,
    storeFile: values.storeFile,
    project: values.project,
    upload,
    bucket: values.bucket,
  };
}

/**
 * Writes a file, creating parent directories.
 *
 * @param path Path to write.
 * @param content File contents.
 */
function write(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

/**
 * Uploads the published files to the data bucket the site reads from.
 *
 * @param bucketName Bucket name.
 * @param json Snapshot JSON.
 * @param kml KML document.
 */
async function upload(
  bucketName: string,
  json: string,
  kml: string,
): Promise<void> {
  const bucket = new Storage().bucket(bucketName);

  await Promise.all([
    bucket.file("listings.json").save(json, {
      contentType: "application/json; charset=utf-8",
      resumable: false,
      metadata: { cacheControl: "public, max-age=60" },
    }),
    bucket.file("listings.kml").save(kml, {
      contentType: "application/vnd.google-earth.kml+xml; charset=utf-8",
      resumable: false,
      metadata: { cacheControl: "public, max-age=300" },
    }),
  ]);
}

/**
 * Reads the store, publishes the snapshot locally and, when asked, to the
 * bucket the website fetches from.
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

  const validated: Listing[] = ListingSchema.array().parse(listings);
  const json = JSON.stringify(validated, null, 2) + "\n";
  const kml = buildKml(validated);

  const output = flags.out ?? DEFAULT_OUTPUT;
  write(output, json);
  write(PUBLIC_JSON, json);
  write(PUBLIC_KML, kml);

  if (flags.upload) {
    const bucketName = flags.bucket ?? DEFAULT_BUCKET;
    await upload(bucketName, json, kml);
    console.log(`uploaded     gs://${bucketName}/listings.json and listings.kml`);
  }

  const published = validated.filter((listing) => listing.status === "published");
  const withheld = validated.length - published.length;
  const boroughs = new Set(published.map((listing) => listing.venue.borough));

  console.log(
    `${published.length} published, ${withheld} withheld, ` +
      `${boroughs.size} borough(s), store ${config.kind}`,
  );
  console.log(`written ${output}`);
  console.log(`written ${PUBLIC_JSON}`);
  console.log(`written ${PUBLIC_KML} (${(kml.match(/<Placemark>/g) ?? []).length} placemarks)`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
