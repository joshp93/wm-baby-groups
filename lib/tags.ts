export type TagGroup = "activity" | "age" | "cost" | "access";

export interface TagMeta {
  group: TagGroup;
  /** Marker colour for listings whose primary tag is this activity. */
  colour?: string;
}

/**
 * The spike's controlled vocabulary. In the real system these live in the
 * `tags` collection, are approved by a human, and the tagging agent can only
 * apply terms from this list.
 */
export const TAGS: Record<string, TagMeta> = {
  "Rhyme time": { group: "activity", colour: "#0f766e" },
  "Story time": { group: "activity", colour: "#0f766e" },
  Music: { group: "activity", colour: "#0f766e" },
  "Stay & play": { group: "activity", colour: "#ea580c" },
  "Soft play": { group: "activity", colour: "#ea580c" },
  Sensory: { group: "activity", colour: "#7c3aed" },
  "Baby massage": { group: "activity", colour: "#7c3aed" },
  "Baby yoga": { group: "activity", colour: "#7c3aed" },
  Swimming: { group: "activity", colour: "#0284c7" },
  Outdoor: { group: "activity", colour: "#16a34a" },
  "Arts & crafts": { group: "activity", colour: "#db2777" },
  "Breastfeeding support": { group: "activity", colour: "#be123c" },

  "0-6 months": { group: "age" },
  "6-12 months": { group: "age" },
  "1-2 years": { group: "age" },
  "2-4 years": { group: "age" },
  "Under 5": { group: "age" },
  "Under 1": { group: "age" },

  Free: { group: "cost" },
  "Drop-in": { group: "cost" },
  "Booking required": { group: "cost" },
  Course: { group: "cost" },

  "SEND friendly": { group: "access" },
  "Term time only": { group: "access" },
  "Baby changing": { group: "access" },
  Parking: { group: "access" },
  Café: { group: "access" },
};

export const DEFAULT_PIN_COLOUR = "#0f766e";

/**
 * Picks the marker colour from the listing's first activity tag.
 *
 * @param tags Tag ids applied to the listing.
 * @returns Hex colour, or the default when no activity tag is present.
 */
export function pinColourFor(tags: string[]): string {
  for (const tag of tags) {
    const meta = TAGS[tag];
    if (meta?.colour) return meta.colour;
  }
  return DEFAULT_PIN_COLOUR;
}

/**
 * Lists the activity tags offered as filter chips.
 *
 * @returns Tag ids in vocabulary order.
 */
export function activityTags(): string[] {
  return Object.entries(TAGS)
    .filter(([, meta]) => meta.group === "activity")
    .map(([tag]) => tag);
}
