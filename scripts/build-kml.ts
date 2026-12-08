import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { buildKml } from "../lib/kml";
import { activeSnapshotPath, loadListings } from "../lib/snapshot";

const OUTPUT = "public/listings.kml";

/**
 * Writes the KML the "Download for Google Maps" button serves.
 *
 * Runs before `next build`, so a fresh clone with only the fixture still ships a
 * KML. It always reflects whichever snapshot is active.
 */
function main(): void {
  const listings = loadListings();
  const kml = buildKml(listings);

  mkdirSync(dirname(OUTPUT), { recursive: true });
  writeFileSync(OUTPUT, kml);

  const placemarks = (kml.match(/<Placemark>/g) ?? []).length;
  console.log(
    `wrote ${OUTPUT}: ${placemarks} placemarks from ${activeSnapshotPath()}`,
  );
}

main();
