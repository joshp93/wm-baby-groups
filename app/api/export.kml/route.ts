import { connection } from "next/server";
import { getAllListings } from "@/lib/listings";
import { buildKml } from "@/lib/kml";

/**
 * Serves the published listings as a KML document for import into Google
 * My Maps, Google Earth and similar tools.
 *
 * @returns The KML file as a download.
 */
export async function GET(): Promise<Response> {
  await connection();
  const kml = buildKml(getAllListings());

  return new Response(kml, {
    headers: {
      "Content-Type": "application/vnd.google-earth.kml+xml; charset=utf-8",
      "Content-Disposition":
        'attachment; filename="west-midlands-baby-groups.kml"',
      "Cache-Control": "public, max-age=300",
    },
  });
}
