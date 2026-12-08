import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CACHE_DIR } from "./config";

export interface GeoResult {
  lat: number;
  lng: number;
  district: string;
  ward: string | null;
}

type Cache = Record<string, GeoResult | null>;

const ENDPOINT = "https://api.postcodes.io/postcodes/";

/**
 * Loads the geocoding cache from disk.
 *
 * @param cacheDir Directory holding `.cache`.
 * @returns Postcode to result map.
 */
function readCache(cacheDir: string): Cache {
  const file = join(cacheDir, "postcodes.json");
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, "utf8")) as Cache;
  } catch {
    return {};
  }
}

/**
 * Writes the geocoding cache back to disk.
 *
 * @param cacheDir Directory holding `.cache`.
 * @param cache Postcode to result map.
 */
function writeCache(cacheDir: string, cache: Cache): void {
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(join(cacheDir, "postcodes.json"), JSON.stringify(cache, null, 2));
}

/**
 * Resolves a postcode to coordinates and district, caching every answer.
 *
 * postcodes.io is free and its results may be stored, unlike commercial
 * geocoders. A postcode that does not resolve is cached as null so the pipeline
 * does not hammer the service on every run.
 *
 * @param postcode Normalised postcode.
 * @param options Cache directory override.
 * @returns Coordinates and district, or null when unknown.
 */
export async function geocodePostcode(
  postcode: string,
  options: { cacheDir?: string } = {},
): Promise<GeoResult | null> {
  const cacheDir = options.cacheDir ?? CACHE_DIR;
  const cache = readCache(cacheDir);

  if (postcode in cache) return cache[postcode];

  try {
    const response = await fetch(`${ENDPOINT}${encodeURIComponent(postcode)}`, {
      headers: { "user-agent": "wm-baby-groups/0.1" },
      signal: AbortSignal.timeout(15_000),
    });

    if (response.status === 404) {
      cache[postcode] = null;
      writeCache(cacheDir, cache);
      return null;
    }

    if (!response.ok) return null;

    const payload = (await response.json()) as {
      result?: {
        latitude: number;
        longitude: number;
        admin_district: string;
        admin_ward?: string | null;
      } | null;
    };

    if (!payload.result) {
      cache[postcode] = null;
      writeCache(cacheDir, cache);
      return null;
    }

    const result: GeoResult = {
      lat: payload.result.latitude,
      lng: payload.result.longitude,
      district: payload.result.admin_district,
      ward: payload.result.admin_ward ?? null,
    };

    cache[postcode] = result;
    writeCache(cacheDir, cache);
    return result;
  } catch {
    return null;
  }
}
