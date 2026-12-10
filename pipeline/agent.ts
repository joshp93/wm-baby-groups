import { z } from "zod";
import type { ExtractedRecord, ExtractionResult } from "./extract/types";
import type { SourceConfig } from "./sources";

const AgentRecordSchema = z.object({
  sourceRef: z.string().min(1),
  title: z.string().min(1),
  category: z.string().nullable().default(null),
  description: z.string().default(""),
  venueName: z.string().min(1),
  addressLines: z.array(z.string()).default([]),
  postcode: z.string().min(5),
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

/**
 * Reads the agent configuration from the environment.
 *
 * @returns Configuration, or null when the agent is not set up.
 */
export function agentConfigFromEnv(): AgentConfig | null {
  const apiKey = process.env.WM_AGENT_API_KEY;
  if (!apiKey) return null;

  return {
    baseUrl: (process.env.WM_AGENT_BASE_URL ?? "https://api.openai.com/v1").replace(
      /\/$/,
      "",
    ),
    apiKey,
    model: process.env.WM_AGENT_MODEL ?? "gpt-4.1-mini",
  };
}

export interface AgentExtractionInput {
  source: SourceConfig;
  brief: string;
  document: string;
  config?: AgentConfig;
}

/**
 * Runs a source brief against one document and returns validated records.
 *
 * The agent is given a single document and a schema; it never decides what to
 * fetch next. Anything it returns is re-validated here, so a malformed response
 * fails loudly rather than corrupting the dataset.
 *
 * @param input Source, brief text, document body and optional config.
 * @returns Records in the pipeline's shape.
 * @throws When the agent is not configured or returns unusable output.
 */
export async function extractWithAgent({
  source,
  brief,
  document,
  config = agentConfigFromEnv() ?? undefined,
}: AgentExtractionInput): Promise<ExtractionResult> {
  if (!config) {
    throw new Error(
      "agent extraction is not configured: set WM_AGENT_API_KEY, WM_AGENT_MODEL and optionally WM_AGENT_BASE_URL",
    );
  }

  const trimmed =
    document.length > MAX_DOCUMENT_CHARS
      ? document.slice(0, MAX_DOCUMENT_CHARS)
      : document;

  const response = await fetch(`${config.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${config.apiKey}`,
    },
    signal: AbortSignal.timeout(180_000),
    body: JSON.stringify({
      model: config.model,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: brief },
        {
          role: "user",
          content:
            `Source: ${source.name}\nURL: ${source.url}\n\n` +
            `Return JSON of the form {"records": [...]}.\n\n` +
            trimmed,
        },
      ],
    }),
  });

  if (!response.ok) {
    throw new Error(
      `agent request failed: ${response.status} ${await response.text()}`,
    );
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = payload.choices?.[0]?.message?.content;
  if (!content) throw new Error("agent returned an empty response");

  const parsed = AgentResponseSchema.parse(JSON.parse(content));

  const records: ExtractedRecord[] = parsed.records.map((record) => ({
    ...record,
    contact:
      record.contact?.phone || record.contact?.email ? record.contact : undefined,
  }));

  return { records, skipped: [] };
}
