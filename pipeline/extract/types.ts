export interface ExtractedSchedule {
  days: string[];
  /** Slots shared by every day; end is absent when the source prints only a start. */
  slots?: Array<{ start: string; end?: string }>;
  /** Per-day slots when the days differ. */
  slotsByDay?: Record<string, Array<{ start: string; end?: string }>>;
  /** One-off session as wall-clock `yyyy-mm-ddThh:mm`; overrides the recurrence. */
  oneOff?: string;
  /** Monthly rule: nth weekday, or a fixed day of the month. */
  monthly?: { nth?: number; weekday?: string; day?: number };
}

/**
 * One record as an extractor sees it, before geocoding and publication.
 *
 * Everything here comes from the source document. Nothing is inferred.
 */
export interface ExtractedRecord {
  /** Ties the record to the row, card or image region it came from. */
  sourceRef: string;
  title: string;
  /** The source's own name for the activity, e.g. the table it came from. */
  category: string | null;
  description: string;
  venueName: string;
  addressLines: string[];
  postcode: string | null;
  schedule: ExtractedSchedule | null;
  termTimeOnly: boolean;
  ages: { minMonths: number; maxMonths: number } | null;
  /** Cost as the source words it; null when nothing is printed. */
  price?: { label: string; isFree: boolean } | null;
  contact?: { phone?: string; email?: string };
  bookingUrl?: string;
  confidence: number;
  needsReview: boolean;
  reviewReasons: string[];
  /** Field name to the exact source text it was read from. */
  evidence: Record<string, string>;
}

export interface SkippedRow {
  sourceRef: string;
  reason: string;
  detail: string;
}

export interface ExtractionResult {
  records: ExtractedRecord[];
  skipped: SkippedRow[];
  /** Model tokens spent producing these records, when an agent was used. */
  usage?: TokenUsage;
}

/** Token counts reported by the model endpoint. */
export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  cacheHitTokens: number;
  cacheMissTokens: number;
}


