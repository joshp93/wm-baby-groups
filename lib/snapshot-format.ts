import { ListingSchema, type Listing } from "./schema";

/**
 * Where the published snapshot lives. Empty means "same origin", which is what
 * local development and previews use.
 */
const DEFAULT_BASE =
  process.env.NODE_ENV === "development"
    ? ""
    : "https://storage.googleapis.com/wm-baby-groups-data";

export const SNAPSHOT_BASE =
  process.env.NEXT_PUBLIC_SNAPSHOT_BASE ?? DEFAULT_BASE;

/**
 * Validates a published snapshot payload.
 *
 * Accepts both `{ listings: [...] }` and a bare array, because the pipeline has
 * written both shapes over time.
 *
 * @param payload Parsed JSON from the snapshot.
 * @returns Validated listings.
 * @throws When the payload is missing or does not match the schema.
 */
export function parseSnapshot(payload: unknown): Listing[] {
  const raw = Array.isArray(payload)
    ? payload
    : (payload as { listings?: unknown } | null)?.listings;

  if (!Array.isArray(raw)) {
    throw new Error("snapshot has no listings array");
  }

  const parsed = ListingSchema.array().safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new Error(
      `snapshot is not valid: ${first?.path.join(".") ?? "?"} ${first?.message ?? ""}`.trim(),
    );
  }

  return parsed.data;
}

/**
 * Builds the URL the site fetches listings from.
 *
 * @param base Origin holding the published files; defaults to the live one.
 * @returns Absolute or root-relative URL.
 */
export function snapshotUrl(base: string = SNAPSHOT_BASE): string {
  return base ? `${base}/listings.json` : "/listings.json";
}

/**
 * Builds the URL of the downloadable KML.
 *
 * @param base Origin holding the published files; defaults to the live one.
 * @returns Absolute or root-relative URL.
 */
export function kmlUrl(base: string = SNAPSHOT_BASE): string {
  return base ? `${base}/listings.kml` : "/listings.kml";
}
