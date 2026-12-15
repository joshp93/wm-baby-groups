import type { LocationFilter } from "./types";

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

/**
 * Asks the backend proxy for address suggestions.
 *
 * Photon and Nominatim are fetched server-side to avoid browser CORS blocks.
 *
 * @param query User input.
 * @returns Suggestions from the geocoding function.
 */
async function callSuggestAddresses(
  query: string,
): Promise<LocationSuggestion[]> {
  const [{ httpsCallable }, { functions }] = await Promise.all([
    import("firebase/functions"),
    import("@/app/admin/firebase"),
  ]);
  const callable = httpsCallable<
    { query: string },
    { suggestions?: LocationSuggestion[] }
  >(functions, "geocodeAddress");
  const result = await callable({ query });
  return Array.isArray(result.data?.suggestions)
    ? result.data.suggestions
    : [];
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
 * Postcode-shaped input uses postcodes.io autocomplete; everything else goes
 * through the same-origin-free geocode callable, which uses Photon with a
 * Nominatim fallback server-side.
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

  try {
    const remote = await callSuggestAddresses(trimmed);
    if (signal?.aborted) return [];
    for (const suggestion of remote) {
      if (seen.has(suggestion.id)) continue;
      seen.add(suggestion.id);
      suggestions.push(suggestion);
      if (suggestions.length >= 8) break;
    }
  } catch {
    // Leave the suggestions we already have; the form still accepts manual entry.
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
