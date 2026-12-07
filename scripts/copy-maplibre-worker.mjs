import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const target = join(root, "public", "vendor", "maplibre-gl");
const source = join(root, "node_modules", "maplibre-gl", "dist");

const files = ["maplibre-gl-worker.mjs", "maplibre-gl-shared.mjs"];

mkdirSync(target, { recursive: true });

for (const file of files) {
  const from = join(source, file);
  if (!existsSync(from)) {
    throw new Error(`Missing MapLibre asset: ${from}`);
  }
  copyFileSync(from, join(target, file));
}

console.log(`Copied ${files.length} MapLibre worker files to public/vendor/maplibre-gl`);
