import { chromium, type Browser, type Page } from "playwright-core";
import {
  agentConfigFromEnv,
  parseAgentRecords,
  toTokenUsage,
  type AgentConfig,
  type RawUsage,
} from "./agent";
import type { ExtractionResult, TokenUsage } from "./extract/types";
import { isPermanent, permanent } from "./errors";
import { RECORD_CONTRACT } from "./prompt";
import { loadRobots } from "./robots";

/** One model round trip per step, tools included. */
const MAX_STEPS = 24;
const MAX_PAGE_CHARS = 24_000;
const MAX_TOOL_CHARS = 64_000;
const MAX_DETAIL_CHARS = 8_000;
const MAX_BATCH_ITEMS = 30;
const MAX_ITEMS = 40;
const CLICK_WAIT_MS = 700;

/**
 * Elements a source can present as "items" to click into: table rows, ARIA
 * rows, cards, list entries and links that are not already inside a card.
 */
const ITEM_SELECTOR =
  'table tbody tr, [role="row"], article, main li, main a[href]';

const TOOLS = [
  {
    type: "function",
    function: {
      name: "open_url",
      description:
        "Open a page on the source site. Returns the visible text and a numbered list of clickable items on that page.",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "Absolute URL on the source site" },
        },
        required: ["url"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "click_item",
      description:
        "Click one of the numbered items returned by open_url or read_page, such as a table row that opens a detail panel. Returns only the text that appeared, not the whole page.",
      parameters: {
        type: "object",
        properties: {
          index: { type: "integer", description: "Item index from the last listing" },
        },
        required: ["index"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "click_items",
      description:
        "Click several numbered items in one call and return the text each one revealed. Prefer this over repeated click_item calls when reading a list of sessions.",
      parameters: {
        type: "object",
        properties: {
          indices: {
            type: "array",
            items: { type: "integer" },
            description: "Item indices from the last listing",
          },
        },
        required: ["indices"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_page",
      description:
        "Return the current page's visible text and item list again, for example after a panel has been read.",
      parameters: { type: "object", properties: {} },
    },
  },
] as const;

interface PageSnapshot {
  url: string;
  title: string;
  text: string;
  items: Array<{ index: number; label: string }>;
  truncated: boolean;
}

interface ToolCall {
  id: string;
  function: { name: string; arguments: string };
}

interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content?: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export interface BrowserAgentSource {
  id: string;
  name: string;
  url: string;
  /** The admin's hint about where and how to look. */
  description: string;
}

export interface BrowserAgentOptions {
  source: BrowserAgentSource;
  config?: AgentConfig;
  maxSteps?: number;
  /** Kept open across calls when the caller already launched one. */
  browser?: Browser;
}

/**
 * Builds the system prompt: the extraction contract plus how the tools work.
 *
 * @returns System message text.
 */
function systemPrompt(): string {
  return [
    "You extract baby and toddler session listings from a website.",
    "",
    RECORD_CONTRACT,
    "",
    "How to work:",
    "- Start by calling open_url on the source URL.",
    "- The result lists numbered items. If details are behind items (table rows, cards), call click_items with all the indices you need, or click_item for a single one. Each returns only the text that appeared for that item, so a batch is much cheaper than one call per item.",
    "- If several items are the same group on different days (headings that differ only by weekday), record them as ONE session with all those days and times, not one record per day.",
    "- If the result says the page text was truncated, open_url or read_page gives the first part only; call read_page after interacting if the details you still need were further down the page.",
    "- You may open other pages on the same site when the source description says the data is spread across pages, or to find a venue's address.",
    "- Only record what the pages actually print. Never invent a venue, time, date, postcode or price.",
    "- If a detail cannot be read, still return the record with needsReview true and a reason.",
    "- When you have every session you can find, reply with the JSON object only and make no tool calls.",
  ].join("\n");
}

/**
 * Builds the first user message for a source.
 *
 * @param source Source being extracted.
 * @returns User message text.
 */
function firstPrompt(source: BrowserAgentSource): string {
  return [
    `Source: ${source.name}`,
    `URL: ${source.url}`,
    `What the owner says about it: ${source.description || "(no description)"}`,
    "",
    "Open the URL and extract every session listed.",
  ].join("\n");
}

/**
 * Reads the visible text of the page, uncapped and with repeated blank lines
 * collapsed.
 *
 * @param page Playwright page.
 * @returns Page text.
 */
async function pageText(page: Page): Promise<string> {
  const raw = await page.evaluate(() => {
    const root =
      document.querySelector("main") ??
      document.querySelector('[role="main"]') ??
      document.body;
    return (root as HTMLElement).innerText ?? "";
  });

  return raw.replace(/\n{3,}/g, "\n\n");
}

/**
 * Extracts the text inserted or changed between two snapshots of a page.
 *
 * Clicks usually add a detail panel below the clicked item; returning only the
 * delta keeps the conversation from growing by a whole page per click.
 *
 * @param before Page text before the click.
 * @param after Page text after the click.
 * @returns The added text, trimmed.
 */
function textDelta(before: string, after: string): string {
  if (before === after) return "";

  let start = 0;
  const max = Math.min(before.length, after.length);
  while (start < max && before[start] === after[start]) start += 1;

  let endBefore = before.length;
  let endAfter = after.length;
  while (
    endBefore > start &&
    endAfter > start &&
    before[endBefore - 1] === after[endAfter - 1]
  ) {
    endBefore -= 1;
    endAfter -= 1;
  }

  return after.slice(start, endAfter).trim();
}

/**
 * Summarises the visible page for the model.
 *
 * @param page Playwright page.
 * @returns URL, title, capped text and clickable items.
 */
async function snapshot(page: Page): Promise<PageSnapshot> {
  const raw = await page.evaluate(
    ({ selector, maxItems }) => {
      const root =
        document.querySelector("main") ??
        document.querySelector('[role="main"]') ??
        document.body;

      const text = (root as HTMLElement).innerText ?? "";
      const items: Array<{ index: number; label: string }> = [];

      const elements = Array.from(document.querySelectorAll(selector));
      elements.forEach((element, position) => {
        if (items.length >= maxItems) return;
        if (!(element as HTMLElement).offsetParent && element.tagName !== "BODY") {
          return;
        }
        if (element.tagName === "A" && element.closest("tr, article, li")) return;

        const label = (element as HTMLElement).innerText
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 120);
        if (!label) return;

        items.push({ index: position, label });
      });

      return { title: document.title, text, items };
    },
    { selector: ITEM_SELECTOR, maxItems: MAX_ITEMS },
  );

  const trimmed = raw.text.replace(/\n{3,}/g, "\n\n");

  return {
    url: page.url(),
    title: raw.title,
    text: trimmed.slice(0, MAX_PAGE_CHARS),
    items: raw.items,
    truncated: trimmed.length > MAX_PAGE_CHARS,
  };
}

interface ClickOutcome {
  index: number;
  label?: string;
  details?: string;
  changed?: boolean;
  error?: string;
}

/**
 * Clicks a set of items and returns only the text each click revealed.
 *
 * Items are clicked from the highest index down: opening one can insert a
 * detail row below it, which would otherwise shift the indices of later items.
 *
 * @param page Playwright page.
 * @param indices Item indices from the last listing.
 * @returns Per-item outcome plus the refreshed item list.
 */
async function clickItems(page: Page, indices: number[]): Promise<unknown> {
  const ordered = [...new Set(indices)].sort((a, b) => b - a);
  const clicked: ClickOutcome[] = [];

  for (const index of ordered) {
    const item = page.locator(ITEM_SELECTOR).nth(index);
    if ((await item.count()) === 0) {
      clicked.push({ index, error: "no item at that index" });
      continue;
    }

    const label = (await item.innerText().catch(() => ""))
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 100);
    const before = await pageText(page);

    try {
      await item.click({ timeout: 4_000 });
    } catch {
      await page.keyboard.press("Escape").catch(() => {});
      await item.click({ timeout: 4_000 }).catch(() => {});
    }

    await page.waitForTimeout(CLICK_WAIT_MS);
    const panel = await visiblePanelText(page);
    const after = await pageText(page);
    const details = (panel || textDelta(before, after)).slice(0, MAX_DETAIL_CHARS);

    clicked.push({ index, label, details, changed: details.length > 0 });
  }

  clicked.sort((a, b) => a.index - b.index);
  const current = await snapshot(page);

  return { url: current.url, clicked, items: current.items };
}

/**
 * Returns the text of a visible detail panel, if one is open.
 *
 * @param page Playwright page.
 * @returns Panel text, or an empty string.
 */
async function visiblePanelText(page: Page): Promise<string> {
  const panels = page.locator(
    '[role="dialog"]:visible, .modal:visible, .offcanvas:visible',
  );
  const count = await panels.count();

  for (let index = 0; index < count; index += 1) {
    const text = (await panels.nth(index).innerText().catch(() => ""))
      .replace(/\s+/g, " ")
      .trim();
    if (text.length > 40) return text.slice(0, MAX_PAGE_CHARS);
  }

  return "";
}

/**
 * Adds one response's token usage to a running total.
 *
 * @param total Usage so far.
 * @param next Usage from the latest response.
 * @returns The combined usage.
 */
function addUsage(
  total: TokenUsage | undefined,
  next: TokenUsage | undefined,
): TokenUsage | undefined {
  if (!next) return total;
  if (!total) return next;

  return {
    promptTokens: total.promptTokens + next.promptTokens,
    completionTokens: total.completionTokens + next.completionTokens,
    cacheHitTokens: total.cacheHitTokens + next.cacheHitTokens,
    cacheMissTokens: total.cacheMissTokens + next.cacheMissTokens,
  };
}

/**
 * Runs one chat completion with tools and retries transient failures.
 *
 * @param config Agent endpoint and credentials.
 * @param messages Conversation so far.
 * @returns The assistant message and its token usage.
 */
async function chat(
  config: AgentConfig,
  messages: ChatMessage[],
): Promise<{ message: ChatMessage; usage?: TokenUsage }> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(`${config.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${config.apiKey}`,
        },
        signal: AbortSignal.timeout(300_000),
        body: JSON.stringify({
          model: config.model,
          temperature: 0,
          tools: TOOLS,
          tool_choice: "auto",
          messages,
        }),
      });

      if (response.status === 429 || response.status >= 500) {
        throw new Error(`transient agent failure: ${response.status}`);
      }
      if (!response.ok) {
        throw permanent(
          `agent request failed: ${response.status} ${(await response.text()).slice(0, 400)}`,
        );
      }

      const payload = (await response.json()) as {
        choices?: Array<{ message?: ChatMessage }>;
        usage?: RawUsage;
      };
      const message = payload.choices?.[0]?.message;
      if (!message) throw permanent("agent returned an empty response");
      return { message, usage: toTokenUsage(payload.usage) };
    } catch (error) {
      if (isPermanent(error)) throw error;
      lastError = error;
      if (attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, 1_500 * attempt));
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error("agent request failed");
}

/**
 * Extracts a source by driving a browser with the agent's tools.
 *
 * The agent decides what to open and click; the tool layer enforces the same
 * origin, robots.txt and a step cap. Records are validated by the shared
 * contract, so a malformed answer fails loudly.
 *
 * @param options Source, optional config and step cap.
 * @returns Records plus anything that could not be used.
 * @throws When the agent is not configured, the source is unreachable or the
 *   agent does not finish within the step cap.
 */
export async function extractWithBrowserAgent({
  source,
  config = agentConfigFromEnv() ?? undefined,
  maxSteps = MAX_STEPS,
  browser: provided,
}: BrowserAgentOptions): Promise<ExtractionResult> {
  if (!config) {
    throw permanent(
      "agent extraction is not configured: set WM_AGENT_API_KEY, WM_AGENT_MODEL and optionally WM_AGENT_BASE_URL",
    );
  }

  const origin = new URL(source.url).origin;
  const rules = await loadRobots(origin);
  const channel = process.env.WM_BROWSER_CHANNEL?.trim();

  const browser =
    provided ??
    (await chromium.launch({
      args: ["--no-sandbox"],
      ...(channel ? { channel } : {}),
    }));

  const page = await browser.newPage({
    userAgent: "wm-baby-groups/0.1 (+https://github.com/joshp93/wm-baby-groups)",
  });

  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt() },
    { role: "user", content: firstPrompt(source) },
  ];

  try {
    let corrections = 0;
    let usage: TokenUsage | undefined;

    for (let step = 1; step <= maxSteps; step += 1) {
      const response = await chat(config, messages);
      const message = response.message;
      usage = addUsage(usage, response.usage);
      messages.push({
        role: "assistant",
        content: message.content ?? "",
        ...(message.tool_calls ? { tool_calls: message.tool_calls } : {}),
      });

      if (!message.tool_calls || message.tool_calls.length === 0) {
        try {
          return {
            records: parseAgentRecords(message.content ?? ""),
            skipped: [],
            ...(usage ? { usage } : {}),
          };
        } catch (error) {
          corrections += 1;
          if (corrections > 1) throw error;

          messages.push({
            role: "user",
            content: `That reply could not be read as the contract: ${
              error instanceof Error ? error.message.slice(0, 300) : "unknown error"
            }. Reply with the JSON object only, no prose.`,
          });
          continue;
        }
      }

      for (const call of message.tool_calls) {
        const result = await runTool(page, origin, rules, call);
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: JSON.stringify(result).slice(0, MAX_TOOL_CHARS),
        });
      }
    }
  } finally {
    await page.close().catch(() => {});
    if (!provided) await browser.close().catch(() => {});
  }

  throw permanent(
    `agent did not return records within ${maxSteps} steps for ${source.id}`,
  );
}

/**
 * Executes one tool call against the browser.
 *
 * @param page Playwright page.
 * @param origin Allowed origin for navigation.
 * @param rules robots.txt rules for that origin.
 * @param call Tool call from the model.
 * @returns Tool result for the conversation.
 */
async function runTool(
  page: Page,
  origin: string,
  rules: Awaited<ReturnType<typeof loadRobots>>,
  call: ToolCall,
): Promise<unknown> {
  let args: Record<string, unknown>;
  try {
    args = JSON.parse(call.function.arguments || "{}") as Record<string, unknown>;
  } catch {
    return { error: "arguments were not valid JSON" };
  }

  try {
    if (call.function.name === "open_url") {
      const url = new URL(String(args.url ?? ""));
      if (url.origin !== origin) {
        return { error: `only ${origin} may be opened` };
      }
      if (!rules.canFetch(`${url.pathname}${url.search}`)) {
        return { error: `robots.txt disallows ${url.pathname}` };
      }

      await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 45_000 });
      await page.waitForTimeout(CLICK_WAIT_MS);
      return await snapshot(page);
    }

    if (call.function.name === "click_item") {
      const index = Number(args.index);
      if (!Number.isInteger(index) || index < 0) {
        return { error: "index must be a non-negative integer" };
      }
      return await clickItems(page, [index]);
    }

    if (call.function.name === "click_items") {
      const indices = Array.isArray(args.indices) ? args.indices.map(Number) : [];
      if (
        indices.length === 0 ||
        indices.some((index) => !Number.isInteger(index) || index < 0)
      ) {
        return { error: "indices must be a non-empty array of non-negative integers" };
      }
      if (indices.length > MAX_BATCH_ITEMS) {
        return { error: `at most ${MAX_BATCH_ITEMS} items per call` };
      }
      return await clickItems(page, indices);
    }

    if (call.function.name === "read_page") {
      return await snapshot(page);
    }

    return { error: `unknown tool ${call.function.name}` };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message.slice(0, 300) : "tool failed",
    };
  }
}
