/** Identifies the crawler honestly and gives operators a way to make contact. */
export const USER_AGENT =
  "wm-baby-groups/0.1 (+https://github.com/joshp93/wm-baby-groups)";

/** Directory for cached documents and geocoding results. Gitignored. */
export const CACHE_DIR = ".cache";

/** Refuse to fetch a document larger than this. */
export const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;

/** Per-request timeout. */
export const REQUEST_TIMEOUT_MS = 30_000;
