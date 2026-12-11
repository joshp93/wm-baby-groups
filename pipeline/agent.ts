import { z } from "zod";
import type { ExtractedRecord, ExtractionResult } from "./extract/types";
import { buildPrompt } from "./prompt";
import type { SourceConfig } from "./sources";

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
      slots: z.array(z.object({ start: z.string(), end: z.string() })).min(1).optional(),
      slotsByDay: z
        .record(z.array(z.object({ start: z.string(), end: z.string() })).min(1))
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
  contact: z
    .object({ phone: z.string().optional(), email: z.string().optional() })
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
 * Downloads an image and encodes it as a data URL.
 *
 * @param url Absolute image URL.
 * @returns `data:<type>;base64,<payload>`.
 * @throws When the image is missing or too large.
 */
async function toDataUrl(url: string): Promise<string> {
  return withRetry(async () => {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(30_000),
      headers: { "user-agent": "wm-baby-groups/0.1" },
    });
    if (!response.ok) {
      throw new Error(`image fetch failed: ${response.status} ${url}`);
    }

    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.byteLength > MAX_IMAGE_BYTES) {
      throw new Error(`image too large (${bytes.byteLength} bytes): ${url}`);
    }

    const type = response.headers.get("content-type") ?? "image/jpeg";
    return `data:${type.split(";")[0]};base64,${bytes.toString("base64")}`;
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
    throw new Error(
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
    throw new Error(`agent request failed: ${response.status} ${body}`);
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = payload.choices?.[0]?.message?.content;
  if (!content) throw new Error("agent returned an empty response");

  const payloadJson: unknown = JSON.parse(content);
  const parsed = AgentResponseSchema.safeParse(payloadJson);

  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, 4)
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    throw new Error(
      `agent returned the wrong shape (${issues})\n--- raw response ---\n${content.slice(0, 2000)}`,
    );
  }

  const records: ExtractedRecord[] = parsed.data.records.map((record, index) => ({
    ...record,
    sourceRef: record.sourceRef ?? `record-${index}`,
    contact:
      record.contact?.phone || record.contact?.email ? record.contact : undefined,
  }));

  return { records, skipped: [] };
}






