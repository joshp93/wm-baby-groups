import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  CACHE_DIR,
  MAX_DOCUMENT_BYTES,
  REQUEST_TIMEOUT_MS,
  USER_AGENT,
} from "./config";
import { loadRobots, type RobotsRules } from "./robots";
import { permanent } from "./errors";

export interface FetchedDocument {
  url: string;
  finalUrl: string;
  status: number;
  contentType: string;
  body: string;
  sha256: string;
  bytes: number;
  fetchedAt: string;
  fromCache: boolean;
}

export interface FetchOptions {
  cacheDir?: string;
  /** How long a cached copy is reused. Default 24 hours. */
  maxAgeMs?: number;
  /** Refuse paths disallowed by robots.txt. Default true. */
  respectRobots?: boolean;
}

const lastFetchByHost = new Map<string, number>();
const robotsByOrigin = new Map<string, RobotsRules>();

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Waits for the given number of milliseconds.
 *
 * @param ms Delay in milliseconds.
 * @returns A promise resolved after the delay.
 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Hashes a URL so it can be used as a cache file name.
 *
 * @param url Absolute URL.
 * @returns Hex digest.
 */
function cacheKey(url: string): string {
  return createHash("sha1").update(url).digest("hex");
}

/**
 * Returns robots rules for an origin, fetching them at most once per process.
 *
 * @param origin Scheme and host.
 * @returns Cached rules.
 */
async function robotsFor(origin: string): Promise<RobotsRules> {
  const existing = robotsByOrigin.get(origin);
  if (existing) return existing;

  const rules = await loadRobots(origin);
  robotsByOrigin.set(origin, rules);
  return rules;
}

/**
 * Fetches a document politely and caches it on disk.
 *
 * Honours robots.txt, a per-host crawl delay, a size cap and a timeout. A
 * cached copy younger than `maxAgeMs` is returned without touching the network.
 *
 * @param url Absolute URL to fetch.
 * @param options Cache and politeness overrides.
 * @returns The document, its hash and whether it came from cache.
 * @throws If robots.txt disallows the path, the host is unreachable, or the
 *   response exceeds the size cap.
 */
export async function fetchDocument(
  url: string,
  options: FetchOptions = {},
): Promise<FetchedDocument> {
  const cacheDir = options.cacheDir ?? CACHE_DIR;
  const maxAgeMs = options.maxAgeMs ?? ONE_DAY_MS;
  const respectRobots = options.respectRobots ?? true;

  const parsed = new URL(url);
  const origin = parsed.origin;

  if (respectRobots) {
    const rules = await robotsFor(origin);
    if (!rules.canFetch(`${parsed.pathname}${parsed.search}`)) {
      throw permanent(`robots.txt disallows ${parsed.pathname} on ${origin}`);
    }
  }

  const directory = join(cacheDir, "documents");
  mkdirSync(directory, { recursive: true });
  const file = join(directory, `${cacheKey(url)}.json`);

  if (existsSync(file)) {
    const cached = JSON.parse(readFileSync(file, "utf8")) as FetchedDocument;
    const age = Date.now() - Date.parse(cached.fetchedAt);
    if (age >= 0 && age < maxAgeMs) {
      return { ...cached, fromCache: true };
    }
  }

  const rules = respectRobots
    ? await robotsFor(origin)
    : { crawlDelayMs: 0 };
  const last = lastFetchByHost.get(parsed.host) ?? 0;
  const wait = last + rules.crawlDelayMs - Date.now();
  if (wait > 0) await sleep(wait);

  const response = await fetch(url, {
    headers: { "user-agent": USER_AGENT, accept: "text/html,application/xhtml+xml" },
    redirect: "follow",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  const body = await response.text();
  const bytes = Buffer.byteLength(body, "utf8");
  if (bytes > MAX_DOCUMENT_BYTES) {
    throw new Error(`response too large: ${bytes} bytes from ${url}`);
  }

  const document: FetchedDocument = {
    url,
    finalUrl: response.url,
    status: response.status,
    contentType: response.headers.get("content-type") ?? "",
    body,
    sha256: createHash("sha256").update(body).digest("hex"),
    bytes,
    fetchedAt: new Date().toISOString(),
    fromCache: false,
  };

  lastFetchByHost.set(parsed.host, Date.now());

  if (response.ok) {
    writeFileSync(file, JSON.stringify(document), "utf8");
  }

  return document;
}
