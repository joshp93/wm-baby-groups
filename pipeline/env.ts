import { existsSync, readFileSync } from "node:fs";

/**
 * Loads `KEY=value` pairs from a dotenv file into `process.env`.
 *
 * Deliberately tiny: the pipeline only needs a handful of settings, and adding
 * a dependency for this would be silly. Existing environment variables win.
 *
 * @param path File to read, relative to the working directory.
 */
export function loadEnvFile(path = ".env.local"): void {
  if (!existsSync(path)) return;

  for (const rawLine of readFileSync(path, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;

    const [, key, value] = match;
    if (process.env[key] !== undefined) continue;
    process.env[key] = value.replace(/^["']|["']$/g, "");
  }
}
