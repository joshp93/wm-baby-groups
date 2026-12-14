import { TAGS } from "../lib/tags";

interface Rule {
  tag: string;
  patterns: RegExp[];
}

/**
 * Vocabulary terms matched against text the source actually printed.
 *
 * A rule only fires on words that appear in the title or description, so the
 * tag is traceable to the source rather than inferred.
 */
const TEXT_RULES: Rule[] = [
  {
    tag: "Stay & play",
    patterns: [
      /stay\s*(?:and|&)\s*play/,
      /parent\s*(?:and|&)\s*(?:toddler|baby)/,
      /toddler\s*group/,
      /\bplaygroup\b/,
    ],
  },
  {
    tag: "Rhyme time",
    patterns: [/rhyme\s*time/, /bounce\s*(?:and|&)\s*rhyme/, /rhyme\s*(?:and|&)\s*story/],
  },
  { tag: "Story time", patterns: [/story\s*time/, /book\s*club/] },
  { tag: "Sensory", patterns: [/\bsensory\b/] },
  { tag: "Baby massage", patterns: [/baby\s*massage/] },
  { tag: "Baby yoga", patterns: [/baby\s*yoga/] },
  { tag: "Soft play", patterns: [/soft\s*play/] },
  { tag: "Swimming", patterns: [/\bswim(?:ming)?\b/, /\baqua\b/] },
  {
    tag: "Outdoor",
    patterns: [/\boutdoor\b/, /forest\s*school/, /\bnature\b/, /explorers?\b/],
  },
  { tag: "Arts & crafts", patterns: [/\bcrafts?\b/, /messy\s*play/] },
  { tag: "Music", patterns: [/\bmusic\b/, /\bsinging\b/, /\bsongs?\b/] },
  {
    tag: "Breastfeeding support",
    patterns: [/breast\s*feeding/, /\bbfn\b/],
  },
];

export interface TagInput {
  title: string;
  description: string;
  /** The source's own label for the activity, e.g. its table heading. */
  category?: string | null;
  termTimeOnly?: boolean;
  bookingUrl?: string;
  isFree?: boolean;
}

/**
 * Normalises text so `&`, `and` and punctuation variations match the same rule.
 *
 * @param input Raw text.
 * @returns Lowercase text with ampersands spelled out.
 */
function normalise(input: string): string {
  return input
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Applies the approved vocabulary to a record.
 *
 * Only tags present in `lib/tags.ts` can be returned, and only when the source
 * text or the record's own facts justify them.
 *
 * @param input Extracted fields for one record.
 * @returns Tag ids, in vocabulary order.
 */
export function tagListing(input: TagInput): string[] {
  const text = normalise(
    `${input.title} ${input.description} ${input.category ?? ""}`,
  );
  const tags = new Set<string>();

  for (const rule of TEXT_RULES) {
    if (!(rule.tag in TAGS)) continue;
    if (rule.patterns.some((pattern) => pattern.test(text))) tags.add(rule.tag);
  }

  if (input.isFree && "Free" in TAGS) tags.add("Free");
  if (input.bookingUrl && "Booking required" in TAGS) tags.add("Booking required");
  if (input.termTimeOnly && "Term time only" in TAGS) tags.add("Term time only");

  return [...tags];
}
