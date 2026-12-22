import { z } from "zod";
import sharp from "sharp";
import { permanent } from "./errors";
import type { ExtractedRecord, ExtractionResult, TokenUsage } from "./extract/types";
import { buildPrompt } from "./prompt";
import type { SourceConfig } from "./sources";

const AgentSlotSchema = z.object({
  start: z.string(),
  end: z.string().nullable().optional(),
});

const AgentRecordSchema = z.object({
  sourceRef: z.string().min(1).optional(),
  title: z.string().min(1),
  category: z.string().nullable().default(null),
  description: z.string().default(""),
  venueName: z.string().min(1),
  addressLines: z.array(z.string()).default([]),
  postcode: z.string().nullable().default(null),
  schedule: z
    .object({
      days: z.array(z.string()),
      slots: z.array(AgentSlotSchema).min(1).optional(),
      slotsByDay: z
        .record(z.array(AgentSlotSchema).min(1))
        .optional(),
      /** `yyyy-mm-dd` when the item prints a specific calendar date. */
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      /** Monthly rule: nth weekday, or a fixed day of the month. */
      monthly: z
        .object({
          nth: z.number().int().min(1).max(5).optional(),
          weekday: z.string().optional(),
          day: z.number().int().min(1).max(31).optional(),
        })
        .optional(),
    })
    .nullable()
    .default(null),
  termTimeOnly: z.boolean().default(false),
  ages: z
    .object({ minMonths: z.number(), maxMonths: z.number() })
    .nullable()
    .default(null),
  price: z
    .object({ label: z.string().min(1), isFree: z.boolean() })
    .nullable()
    .default(null),
  bookingUrl: z.string().nullable().optional(),
  contact: z
    .object({
      phone: z.string().nullable().optional(),
      email: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
  confidence: z.number().min(0).max(1).default(0.5),
  needsReview: z.boolean().default(false),
  reviewReasons: z.array(z.string()).default([]),
  evidence: z.record(z.string()).default({}),
});

const AgentResponseSchema = z.object({
  records: z.array(AgentRecordSchema),
});

export interface AgentConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

const MAX_DOCUMENT_CHARS = 60_000;
const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_IMAGE_WIDTH = 1600;
const JPEG_QUALITY = 80;

export type UserContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

/**
 * Reads the agent configuration from the environment.
 *
 * @returns Configuration, or null when the agent is not set up.
 */
export function agentConfigFromEnv(): AgentConfig | null {
  const apiKey = process.env.WM_AGENT_API_KEY?.trim();
  if (!apiKey) return null;

  return {
    baseUrl: (process.env.WM_AGENT_BASE_URL ?? "https://api.openai.com/v1")
      .trim()
      .replace(/\/$/, ""),
    apiKey,
    model: process.env.WM_AGENT_MODEL?.trim() || "gpt-4.1-mini",
  };
}

/**
 * Builds the user message content. A plain string when there are no images,
 * otherwise the OpenAI-style array of text and image parts.
 *
 * @param prompt Text instructions and document body.
 * @param imageDataUrls Images as data URLs.
 * @returns Message content for the chat request.
 */
export function buildUserContent(
  prompt: string,
  imageDataUrls: string[],
): string | UserContentPart[] {
  if (imageDataUrls.length === 0) return prompt;

  return [
    { type: "text", text: prompt },
    ...imageDataUrls.map(
      (url) => ({ type: "image_url", image_url: { url } }) as UserContentPart,
    ),
  ];
}

/**
 * Waits for a number of milliseconds.
 *
 * @param ms Delay.
 * @returns A promise resolved after the delay.
 */
function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Runs a request, retrying transient failures.
 *
 * A nightly run should not lose a whole source because the provider throttled
 * one call or a download blipped.
 *
 * @param run Function performing the request.
 * @param attempts Total attempts.
 * @returns The successful response.
 * @throws The last error when every attempt fails.
 */
async function withRetry<T>(
  run: () => Promise<T>,
  attempts = 3,
): Promise<T> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await pause(1500 * attempt);
    }
  }

  throw lastError instanceof Error ? lastError : new Error("request failed");
}

/**
 * Downloads an image, retrying transient failures.
 *
 * @param url Absolute image URL.
 * @returns The image bytes.
 * @throws When the response is not an image or is too large.
 */
async function fetchImage(url: string): Promise<Buffer> {
  return withRetry(async () => {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(30_000),
      headers: { "user-agent": "wm-baby-groups/0.1" },
    });
    if (!response.ok) {
      throw new Error(`image fetch failed: ${response.status} ${url}`);
    }

    const contentType = (response.headers.get("content-type") ?? "")
      .split(";")[0]
      .trim()
      .toLowerCase();
    if (!contentType.startsWith("image/")) {
      throw new Error(
        `image fetch returned ${contentType || "no content type"}: ${url}`,
      );
    }

    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.byteLength > MAX_IMAGE_BYTES) {
      throw new Error(`image too large (${bytes.byteLength} bytes): ${url}`);
    }

    return bytes;
  });
}

/**
 * Downloads an image, normalises it and encodes it as a data URL.
 *
 * Images are re-encoded as JPEG and capped in width so the request stays small
 * and any format the model rejects is converted to one it accepts.
 *
 * @param url Absolute image URL.
 * @returns `data:image/jpeg;base64,<payload>`.
 * @throws When the image is missing, not an image, or cannot be decoded.
 */
async function toDataUrl(url: string): Promise<string> {
  const bytes = await fetchImage(url);

  const jpeg = await sharp(bytes)
    .rotate()
    .resize({ width: MAX_IMAGE_WIDTH, withoutEnlargement: true })
    .jpeg({ quality: JPEG_QUALITY })
    .toBuffer();

  return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
}

/**
 * Strips a Markdown code fence around a JSON payload.
 *
 * @param content Raw model output.
 * @returns The payload without fences.
 */
function unfence(content: string): string {
  const trimmed = content.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced ? fenced[1] : trimmed;
}

/**
 * Drops a null or empty slot end so only printed end times are kept.
 *
 * @param slot Slot as returned by the model.
 * @returns Slot with an optional end.
 */
function cleanSlot(slot: {
  start: string;
  end?: string | null;
}): { start: string; end?: string } {
  return { start: slot.start, ...(slot.end ? { end: slot.end } : {}) };
}

/**
 * Validates and converts an agent response into pipeline records.
 *
 * @param content Raw model output holding `{ "records": [...] }`.
 * @returns Records in the pipeline's shape.
 * @throws When the payload is not JSON or does not match the contract.
 */
export function parseAgentRecords(content: string): ExtractedRecord[] {
  const text = unfence(content);
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    // A model can wrap the object in a sentence; take the outermost braces.
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    const slice = start === -1 || end <= start ? "" : text.slice(start, end + 1);

    try {
      payload = JSON.parse(slice);
    } catch {
      throw permanent(
        `agent returned invalid JSON\n--- raw response ---\n${content.slice(0, 2000)}`,
      );
    }
  }

  const parsed = AgentResponseSchema.safeParse(payload);

  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, 4)
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    throw permanent(
      `agent returned the wrong shape (${issues})\n--- raw response ---\n${content.slice(0, 2000)}`,
    );
  }

  return parsed.data.records.map((record, index) => {
    const schedule = record.schedule;
    const slots = schedule?.slots?.map(cleanSlot);
    const slotsByDay = schedule?.slotsByDay
      ? Object.fromEntries(
          Object.entries(schedule.slotsByDay).map(([day, daySlots]) => [
            day,
            daySlots.map(cleanSlot),
          ]),
        )
      : undefined;
    const firstSlot = slotsByDay
      ? Object.values(slotsByDay)[0]?.[0]
      : slots?.[0];
    const bookingUrl = record.bookingUrl?.trim() || undefined;

    return {
      ...record,
      ...(bookingUrl ? { bookingUrl } : { bookingUrl: undefined }),
      schedule: schedule
        ? schedule.date && firstSlot
          ? {
              days: [],
              slots: [firstSlot],
              oneOff: `${schedule.date}T${firstSlot.start}`,
            }
          : {
              days:
                schedule.days.length > 0
                  ? schedule.days
                  : Object.keys(slotsByDay ?? {}),
              ...(slots ? { slots } : {}),
              ...(slotsByDay ? { slotsByDay } : {}),
              ...(schedule.monthly ? { monthly: schedule.monthly } : {}),
            }
        : null,
      sourceRef: record.sourceRef ?? `record-${index}`,
      contact:
        record.contact?.phone || record.contact?.email
          ? {
              ...(record.contact.phone ? { phone: record.contact.phone } : {}),
              ...(record.contact.email ? { email: record.contact.email } : {}),
            }
          : undefined,
    };
  });
}

export interface AgentExtractionInput {
  source: SourceConfig;
  brief: string;
  document: string;
  /** Images to send with the document, e.g. a timetable flyer. */
  images?: string[];
  config?: AgentConfig;
}

/**
 * Runs a source brief against one document, with optional images, and returns
 * validated records.
 *
 * The agent is given a single document and a schema; it never decides what to
 * fetch next. Anything it returns is re-validated here, so a malformed response
 * fails loudly rather than corrupting the dataset.
 *
 * @param input Source, brief text, document body, image URLs and optional config.
 * @returns Records in the pipeline's shape.
 * @throws When the agent is not configured or returns unusable output.
 */
export async function extractWithAgent({
  source,
  brief,
  document,
  images = [],
  config = agentConfigFromEnv() ?? undefined,
}: AgentExtractionInput): Promise<ExtractionResult> {
  if (!config) {
    throw permanent(
      "agent extraction is not configured: set WM_AGENT_API_KEY, WM_AGENT_MODEL and optionally WM_AGENT_BASE_URL (see .env.example)",
    );
  }

  const trimmed =
    document.length > MAX_DOCUMENT_CHARS
      ? document.slice(0, MAX_DOCUMENT_CHARS)
      : document;

  const dataUrls: string[] = [];
  for (const image of images.slice(0, MAX_IMAGES)) {
    dataUrls.push(await toDataUrl(image));
  }

  const prompt = buildPrompt(source, trimmed);

  const response = await withRetry(async () => {
    const result = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.apiKey}`,
      },
      signal: AbortSignal.timeout(300_000),
      body: JSON.stringify({
        model: config.model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: brief },
          { role: "user", content: buildUserContent(prompt, dataUrls) },
        ],
      }),
    });

    if (result.status === 429 || result.status >= 500) {
      throw new Error(`transient agent failure: ${result.status}`);
    }

    return result;
  });

  if (!response.ok) {
    const body = (await response.text()).slice(0, 500);
    throw permanent(`agent request failed: ${response.status} ${body}`);
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: RawUsage;
  };
  const content = payload.choices?.[0]?.message?.content;
  if (!content) throw permanent("agent returned an empty response");

  const usage = toTokenUsage(payload.usage);

  return {
    records: parseAgentRecords(content),
    skipped: [],
    ...(usage ? { usage } : {}),
  };
}

export interface RawUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_cache_hit_tokens?: number;
  prompt_cache_miss_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number };
}

/**
 * Normalises the provider's usage block.
 *
 * @param raw Usage block from the chat response.
 * @returns Token counts, or undefined when the provider sent none.
 */
export function toTokenUsage(raw: RawUsage | undefined): TokenUsage | undefined {
  if (!raw) return undefined;

  const promptTokens = raw.prompt_tokens ?? 0;
  const completionTokens = raw.completion_tokens ?? 0;
  if (promptTokens === 0 && completionTokens === 0) return undefined;

  return {
    promptTokens,
    completionTokens,
    cacheHitTokens:
      raw.prompt_cache_hit_tokens ?? raw.prompt_tokens_details?.cached_tokens ?? 0,
    cacheMissTokens: raw.prompt_cache_miss_tokens ?? 0,
  };
}






