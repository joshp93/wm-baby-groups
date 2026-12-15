import type { LocationFilter } from "./types";

/** West Midlands bounding box used to bias address suggestions. */
const PHOTON_BBOX = "-2.5,52.2,-1.3,52.8";

/** Partial/full UK postcode or outcode, with or without spaces. */
const POSTCODE_LOOKING = /^[A-Z]{1,2}\d[A-Z\d]?\s*\d?[A-Z]{0,2}$/i;

/** Full UK postcode anywhere inside a longer address query. */
const FULL_POSTCODE = /\b([A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})\b/i;

export interface LocationSuggestion {
  id: string;
  label: string;
  /** Null for postcode suggestions, which are resolved on selection. */
  lat: number | null;
  lng: number | null;
  /** Set when selecting the suggestion should look up a postcode. */
  lookupPostcode?: string;
  venueName?: string;
  addressLines?: string[];
  postcode?: string;
}

export interface ResolvedLocation extends LocationFilter {
  venueName: string;
  addressLines: string[];
  postcode: string;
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
 * Builds a single readable address label from Photon properties.
 *
 * @param properties Photon feature properties.
 * @returns Comma-separated label.
 */
function photonLabel(properties: NonNullable<PhotonFeature["properties"]>): string {
  const street =
    properties.housenumber && properties.street
      ? `${properties.housenumber} ${properties.street}`
      : properties.street;
  const parts: string[] = [];

  for (const value of [
    properties.name,
    street,
    properties.district,
    properties.city,
    properties.county,
    properties.postcode,
  ]) {
    const cleaned = value?.trim();
    if (!cleaned) continue;
    if (parts.some((part) => part.toLowerCase() === cleaned.toLowerCase())) {
      continue;
    }
    if (
      properties.name &&
      street &&
      cleaned === street &&
      properties.name.toLowerCase().includes(street.toLowerCase())
    ) {
      continue;
    }
    parts.push(cleaned);
  }

  return parts.join(", ");
}

/**
 * Extracts editable venue/address/postcode fields from Photon properties.
 *
 * @param properties Photon feature properties.
 * @returns Fields for pre-filling the address form.
 */
function photonFields(properties: NonNullable<PhotonFeature["properties"]>): {
  venueName: string;
  addressLines: string[];
  postcode: string;
} {
  const street =
    properties.housenumber && properties.street
      ? `${properties.housenumber} ${properties.street}`
      : properties.street;
  const postcode =
    properties.postcode?.trim() ||
    (properties.osm_value === "postcode" ? properties.name?.trim() ?? "" : "");
  const place = [properties.district, properties.city, properties.county]
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value));
  const addressLines: string[] = [];

  for (const value of [street?.trim(), ...place]) {
    if (!value) continue;
    if (addressLines.some((line) => line.toLowerCase() === value.toLowerCase())) {
      continue;
    }
    if (
      properties.name &&
      value.toLowerCase() === properties.name.trim().toLowerCase()
    ) {
      continue;
    }
    addressLines.push(value);
  }

  const rawName = properties.name?.trim() ?? "";
  const nameIsPlace = [properties.district, properties.city, properties.county]
    .filter(Boolean)
    .some((value) => value?.trim().toLowerCase() === rawName.toLowerCase());
  const venueName =
    rawName &&
    properties.osm_value !== "postcode" &&
    !nameIsPlace &&
    rawName.toLowerCase() !== (street ?? "").trim().toLowerCase()
      ? rawName
      : "";

  return { venueName, addressLines, postcode };
}

/**
 * Looks up a full postcode's coordinates and district.
 *
 * @param postcode UK postcode.
 * @param signal Optional abort signal.
 * @returns Selected location, or null when the postcode does not resolve.
 */
async function resolvePostcode(
  postcode: string,
  signal?: AbortSignal,
): Promise<ResolvedLocation | null> {
  const response = await fetch(
    `https://api.postcodes.io/postcodes/${encodeURIComponent(postcode.replace(/\s+/g, ""))}`,
    { signal },
  );
  if (!response.ok) return null;

  const payload = (await response.json()) as {
    result?: {
      postcode?: string;
      latitude?: number;
      longitude?: number;
      admin_district?: string;
      admin_ward?: string;
    };
  };
  const result = payload.result;
  if (
    !result ||
    typeof result.latitude !== "number" ||
    typeof result.longitude !== "number"
  ) {
    return null;
  }

  const printed = result.postcode ?? postcode.toUpperCase();
  const areaLines = [result.admin_ward, result.admin_district]
    .filter((value): value is string => Boolean(value))
    .filter((value, index, values) => values.indexOf(value) === index);
  const area = areaLines.join(", ");
  return {
    label: area ? `${printed}, ${area}` : printed,
    lat: result.latitude,
    lng: result.longitude,
    venueName: "",
    addressLines: areaLines,
    postcode: printed,
  };
}

/**
 * Suggests matching addresses and postcodes as the user types.
 *
 * Postcode-shaped input uses postcodes.io autocomplete; everything else uses
 * Photon's OpenStreetMap search biased to the West Midlands.
 *
 * @param query Raw input text.
 * @param signal Optional abort signal.
 * @returns Up to eight suggestions, best first.
 */
export async function suggestLocations(
  query: string,
  signal?: AbortSignal,
): Promise<LocationSuggestion[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const compact = trimmed.replace(/\s+/g, "");
  if (
    compact.length >= 3 &&
    compact.length <= 8 &&
    /\d/.test(compact) &&
    POSTCODE_LOOKING.test(trimmed)
  ) {
    try {
      const response = await fetch(
        `https://api.postcodes.io/postcodes/${encodeURIComponent(compact)}/autocomplete`,
        { signal },
      );
      if (response.ok) {
        const payload = (await response.json()) as {
          result?: string[] | null;
        };
        const postcodes = (payload.result ?? []).slice(0, 8);
        if (postcodes.length > 0) {
          return postcodes.map((postcode) => ({
            id: postcode,
            label: postcode,
            lat: null,
            lng: null,
            lookupPostcode: postcode,
          }));
        }
      }
    } catch (error) {
      if (signal?.aborted) return [];
      throw error;
    }
  }

  const suggestions: LocationSuggestion[] = [];
  const seen = new Set<string>();
  const embeddedPostcode = FULL_POSTCODE.exec(trimmed)?.[1]
    ?.toUpperCase()
    .replace(/\s+/g, " ");

  if (embeddedPostcode) {
    seen.add(embeddedPostcode);
    suggestions.push({
      id: `postcode-${embeddedPostcode}`,
      label: `${embeddedPostcode} (postcode)`,
      lat: null,
      lng: null,
      lookupPostcode: embeddedPostcode,
    });
  }

  const response = await fetch(
    `https://photon.komoot.io/api/?q=${encodeURIComponent(trimmed)}&limit=8&lang=en&lat=52.48&lon=-1.9&bbox=${PHOTON_BBOX}`,
    { signal },
  );

  if (response.ok) {
    const payload = (await response.json()) as {
      features?: PhotonFeature[];
    };

    for (const feature of payload.features ?? []) {
      const coordinates = feature.geometry?.coordinates;
      const properties = feature.properties;
      if (!coordinates || !properties) continue;
      const [lng, lat] = coordinates;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const label = photonLabel(properties);
      if (!label) continue;
      const id = `${properties.osm_type ?? "p"}-${properties.osm_id ?? label}-${label}`;
      if (seen.has(id)) continue;
      seen.add(id);
      suggestions.push({
        id,
        label,
        lat,
        lng,
        ...photonFields(properties),
      });
      if (suggestions.length >= 8) break;
    }
  }

  return suggestions;
}

/**
 * Resolves a suggestion into a concrete map location.
 *
 * @param suggestion Suggestion from the autocomplete list.
 * @param signal Optional abort signal.
 * @returns Location with coordinates, or null if a postcode fails to resolve.
 */
export async function resolveLocation(
  suggestion: LocationSuggestion,
  signal?: AbortSignal,
): Promise<ResolvedLocation | null> {
  if (suggestion.lookupPostcode) {
    return resolvePostcode(suggestion.lookupPostcode, signal);
  }
  if (suggestion.lat === null || suggestion.lng === null) return null;
  return {
    label: suggestion.label,
    lat: suggestion.lat,
    lng: suggestion.lng,
    venueName: suggestion.venueName ?? "",
    addressLines: suggestion.addressLines ?? [],
    postcode: suggestion.postcode ?? "",
  };
}
