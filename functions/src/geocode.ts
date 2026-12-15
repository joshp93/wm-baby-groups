/** Address suggestion returned to the client geocoder. */
export interface AddressSuggestion {
  id: string;
  label: string;
  lat: number;
  lng: number;
  venueName: string;
  addressLines: string[];
  postcode: string;
}

const USER_AGENT = "wm-baby-groups/0.1 (+https://wm-baby-groups.web.app)";

/**
 * Fetches a JSON endpoint with a timeout.
 *
 * @param url Absolute URL.
 * @param timeoutMs Timeout in milliseconds.
 * @returns Parsed JSON, or null when the request fails.
 */
async function fetchJson(url: string, timeoutMs: number): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { "user-agent": USER_AGENT },
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Removes duplicate and empty address lines.
 *
 * @param values Candidate lines.
 * @returns Clean, unique lines.
 */
function cleanLines(values: Array<string | undefined | null>): string[] {
  const lines: string[] = [];
  for (const value of values) {
    const cleaned = value?.trim();
    if (!cleaned) continue;
    if (lines.some((line) => line.toLowerCase() === cleaned.toLowerCase())) {
      continue;
    }
    lines.push(cleaned);
  }
  return lines;
}

interface PhotonFeature {
  properties?: {
    name?: string;
    housenumber?: string;
    street?: string;
    district?: string;
    city?: string;
    county?: string;
    postcode?: string;
    osm_type?: string;
    osm_id?: number;
    osm_value?: string;
  };
  geometry?: { coordinates?: [number, number] };
}

/**
 * Queries Photon for address suggestions.
 *
 * @param query User input.
 * @returns Suggestions, or an empty array when Photon is unavailable.
 */
async function fromPhoton(query: string): Promise<AddressSuggestion[]> {
  const payload = (await fetchJson(
    `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=8&lang=en&lat=52.48&lon=-1.9&bbox=-2.5,52.2,-1.3,52.8`,
    1_800,
  )) as { features?: PhotonFeature[] } | null;
  if (!payload?.features) return [];

  const suggestions: AddressSuggestion[] = [];
  const seen = new Set<string>();

  for (const feature of payload.features) {
    const coordinates = feature.geometry?.coordinates;
    const properties = feature.properties;
    if (!coordinates || !properties) continue;
    const [lng, lat] = coordinates;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const street = properties.housenumber && properties.street
      ? `${properties.housenumber} ${properties.street}`
      : properties.street;
    const postcode =
      properties.postcode?.trim() ||
      (properties.osm_value === "postcode" ? properties.name?.trim() ?? "" : "");
    const rawName = properties.name?.trim() ?? "";
    const placeNames = [properties.district, properties.city, properties.county]
      .map((value) => value?.trim())
      .filter((value): value is string => Boolean(value));
    const nameIsPlace = placeNames.some(
      (value) => value.toLowerCase() === rawName.toLowerCase(),
    );
    const venueName =
      rawName &&
      properties.osm_value !== "postcode" &&
      !nameIsPlace &&
      rawName.toLowerCase() !== (street ?? "").trim().toLowerCase()
        ? rawName
        : "";
    const addressLines = cleanLines([
      street,
      ...placeNames.filter(
        (value) => value.toLowerCase() !== rawName.toLowerCase(),
      ),
    ]);
    const label = cleanLines([
      properties.name,
      street,
      properties.district,
      properties.city,
      properties.county,
      properties.postcode,
    ]).join(", ");
    if (!label) continue;

    const id = `p-${properties.osm_type ?? "n"}-${properties.osm_id ?? label}`;
    if (seen.has(id)) continue;
    seen.add(id);
    suggestions.push({
      id,
      label,
      lat,
      lng,
      venueName,
      addressLines,
      postcode,
    });
    if (suggestions.length >= 8) break;
  }

  return suggestions;
}

interface NominatimResult {
  place_id?: number;
  osm_type?: string;
  osm_id?: number;
  lat?: string;
  lon?: string;
  display_name?: string;
  name?: string;
  category?: string;
  addresstype?: string;
  address?: Record<string, string | undefined>;
}

/**
 * Queries Nominatim as the fallback address provider.
 *
 * @param query User input.
 * @returns Suggestions, or an empty array when unavailable.
 */
async function fromNominatim(query: string): Promise<AddressSuggestion[]> {
  const payload = (await fetchJson(
    `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=8&countrycodes=gb&viewbox=-2.5,52.8,-1.3,52.2&q=${encodeURIComponent(query)}`,
    5_000,
  )) as NominatimResult[] | null;
  if (!Array.isArray(payload)) return [];

  const suggestions: AddressSuggestion[] = [];

  for (const item of payload) {
    const lat = Number(item.lat);
    const lng = Number(item.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const address = item.address ?? {};
    const street = [address.house_number, address.road].filter(Boolean).join(" ");
    const postcode = address.postcode?.trim() ?? "";
    const rawName =
      item.name?.trim() ||
      address.amenity ||
      address.building ||
      address.shop ||
      address.tourism ||
      address.leisure ||
      address.place_of_worship ||
      "";
    const placeNames = [
      address.suburb ?? address.neighbourhood ?? address.village ?? address.hamlet,
      address.city ?? address.town ?? address.municipality,
    ].filter((value): value is string => Boolean(value?.trim()));
    const nameIsPlace = placeNames.some(
      (value) => value.toLowerCase() === rawName.toLowerCase(),
    );
    const isPostcode =
      item.addresstype === "postcode" ||
      item.category === "postal" ||
      rawName.toLowerCase() === postcode.toLowerCase();
    const venueName =
      rawName &&
      !isPostcode &&
      !nameIsPlace &&
      rawName.toLowerCase() !== street.toLowerCase()
        ? rawName
        : "";
    const addressLines = cleanLines([
      street,
      ...placeNames.filter(
        (value) => value.toLowerCase() !== rawName.toLowerCase(),
      ),
    ]);
    const label =
      item.display_name?.trim() ||
      cleanLines([venueName, ...addressLines, postcode]).join(", ");

    suggestions.push({
      id: `n-${item.osm_type ?? "n"}-${item.osm_id ?? item.place_id ?? label}`,
      label,
      lat,
      lng,
      venueName,
      addressLines,
      postcode,
    });
    if (suggestions.length >= 8) break;
  }

  return suggestions;
}

/**
 * Suggests addresses for a partial query, preferring Photon then Nominatim.
 *
 * @param query User input.
 * @returns Up to eight suggestions.
 */
export async function suggestAddresses(
  query: string,
): Promise<AddressSuggestion[]> {
  const photon = await fromPhoton(query);
  if (photon.length > 0) return photon;
  return fromNominatim(query);
}
