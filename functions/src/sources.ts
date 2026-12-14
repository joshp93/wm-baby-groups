/**
 * Builds a stable id from a source name.
 *
 * @param name Human-readable name.
 * @returns Lowercase slug, capped at 48 characters.
 */
export function sourceIdFromName(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}
