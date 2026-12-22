import { chromium, type Browser, type Page } from "playwright-core";
import sharp from "sharp";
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
import { loadRobots, type RobotsRules } from "./robots";

/** One model round trip per step, tools included. */
const MAX_STEPS = 24;
const MAX_PAGE_CHARS = 24_000;
const MAX_TOOL_CHARS = 64_000;
const MAX_DETAIL_CHARS = 8_000;
const MAX_BATCH_ITEMS = 30;
const MAX_ITEMS = 40;
const CLICK_WAIT_MS = 700;
const MAX_EXTERNAL_OPENS = 4;
const EXTERNAL_BLOCKED_PATH =
  /\/(checkout|basket|cart|payment|payments|order|orders|register|signup|sign-in|signin|login|account)(\/|$)/i;

interface ToolState {
  /** External URLs seen in snapshots; only these can be opened. */
  discoveredLinks: Set<string>;
  externalRules: Map<string, RobotsRules>;
  externalOpens: number;
}

/** Browser-like UA, with a project suffix; some sites refuse non-Mozilla UAs. */
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 wm-baby-groups/0.1 (+https://github.com/joshp93/wm-baby-groups)";

/**
 * Elements a source can present as "items" to click into: table rows, ARIA
 * rows, cards, list entries and links that are not already inside a card.
 */
const ITEM_SELECTOR =
  'table tbody tr, [role="row"], article, main li, main a[href]';

/** Controls that reveal hidden page content, e.g. "Read More". */
const EXPAND_PATTERN =
  "^(read more|show more|view more|see more|load more|show details|view details|more details|full details)\\b";

const EXPAND_CONTROL_PATTERN = new RegExp(EXPAND_PATTERN, "i");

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
      name: "view_image",
      description:
        "Look at one of the images listed for the current page (posters, flyers, timetables). The image is shown to you in the next message so you can read text printed only in it.",
      parameters: {
        type: "object",
        properties: {
          index: { type: "integer", description: "Image index from the last page snapshot" },
        },
        required: ["index"],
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
  images: Array<{ index: number; label: string }>;
  links: Array<{ label: string; url: string }>;
  truncated: boolean;
}

type ChatContent =
  | string
  | Array<
      | { type: "text"; text: string }
      | { type: "image_url"; image_url: { url: string } }
    >;

interface ToolCall {
  id: string;
  function: { name: string; arguments: string };
}

interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content?: ChatContent | null;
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
    "- Buttons, radio options and submit controls are listed as clickable items too; use them when a page asks you to choose a class or age tab or press a button to see availability. Click one such control at a time with click_item, then read_page: selecting a tab or button can reload the page.",
    "- The snapshot also lists the page's links with their URLs, including links to other sites such as Eventbrite. Open same-site links directly with open_url when they lead to venue details, an info page or a timetable instead of guessing URL paths; never guess URL paths.",
    "- Get details from the source pages first. If a session's price, age range, dates or other printed details are missing from the source, you may open its booking link from the links list with open_url to read them. Never complete a booking or purchase: do not enter personal details, and never click Book, Buy, Get tickets, Pay, Checkout, Register, Reserve, Continue, Confirm or Complete or anything that could start a booking. Stop and return what you have if a control might start a booking. External pages still obey robots.txt and only links listed in snapshots can be opened.",
    "- If several items are the same group on different days (headings that differ only by weekday), record them as ONE session with all those days and times, not one record per day.",
    "- If part of the page is hidden behind a 'Read more' / 'Show more' control, that control is listed as an item: click it and use the text it reveals.",
    "- Pages may print details only in images (posters, flyers, timetables). The snapshot lists visible images; call view_image with an index to look at one and read its text.",
    "- A poster or flyer image beside a session heading belongs to that session: take its day, time, age range and price from the image when the page text lacks them or disagrees, and put the poster wording in evidence.",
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

    // innerText skips display:none and visibility:hidden but still returns
    // fully transparent (opacity:0) text, which some sites leave over images.
    const hidden: Array<{
      element: HTMLElement;
      value: string;
      priority: string;
    }> = [];

    for (const element of Array.from(root.querySelectorAll<HTMLElement>("*"))) {
      const opacity = Number.parseFloat(getComputedStyle(element).opacity);
      if (opacity < 0.05) {
        hidden.push({
          element,
          value: element.style.getPropertyValue("visibility"),
          priority: element.style.getPropertyPriority("visibility"),
        });
        element.style.setProperty("visibility", "hidden", "important");
      }
    }

    const text = (root as HTMLElement).innerText ?? "";

    for (const { element, value, priority } of hidden) {
      if (value) element.style.setProperty("visibility", value, priority);
      else element.style.removeProperty("visibility");
    }

    return text;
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
 * Waits until page text stops changing after an interaction.
 *
 * @param page Playwright page.
 * @param before Text captured before the interaction.
 * @param timeoutMs Longest wait.
 * @returns The settled text (equal to `before` when nothing changed).
 */
async function waitForTextChange(
  page: Page,
  before: string,
  timeoutMs = 1_500,
): Promise<string> {
  const started = Date.now();
  let current = before;
  let lastChange = started;

  while (Date.now() - started < timeoutMs) {
    await page.waitForTimeout(120);
    const next = await pageText(page);
    if (next !== current) {
      current = next;
      lastChange = Date.now();
      continue;
    }
    if (current !== before && Date.now() - lastChange >= 240) break;
  }

  return current;
}

interface ItemRef {
  index: number;
  label: string;
}

/**
 * Lists clickable items and tags each with a data attribute.
 *
 * Besides table rows, cards and list entries, controls whose label starts with
 * "Read More" / "Show More" and similar are included, because they reveal
 * content that is otherwise hidden from the page text.
 *
 * @param page Playwright page.
 * @returns Items with their index and label.
 */
async function collectItems(page: Page): Promise<ItemRef[]> {
  return await page.evaluate(
    ({ selector, maxItems, expandPattern }) => {
      const expand = new RegExp(expandPattern, "i");

      for (const marked of Array.from(
        document.querySelectorAll("[data-wm-item]"),
      )) {
        marked.removeAttribute("data-wm-item");
      }

      const base = Array.from(document.querySelectorAll(selector));
      const extras = Array.from(
        document.querySelectorAll("button, [role='button'], a"),
      ).filter((element) => {
        if (base.includes(element)) return false;
        const label = ((element as HTMLElement).innerText ?? "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 40);
        return expand.test(label);
      });

      const controls: Element[] = [];
      for (const control of Array.from(
        document.querySelectorAll(
          "button, [role='button'], input[type='radio'], input[type='checkbox'], input[type='submit'], input[type='button']",
        ),
      )) {
        if (base.includes(control)) continue;
        let target: Element = control;
        if (
          control instanceof HTMLInputElement &&
          (control.type === "radio" || control.type === "checkbox") &&
          control.id
        ) {
          const label = document.querySelector(`label[for="${control.id}"]`);
          if (label) target = label;
        }
        if (!controls.includes(target)) controls.push(target);
      }

      const candidates: Element[] = [];
      for (const element of [...base, ...extras, ...controls]) {
        if (!candidates.includes(element)) candidates.push(element);
      }

      const items: Array<{ index: number; label: string }> = [];
      let index = 0;

      for (const element of candidates) {
        if (items.length >= maxItems) break;
        if (!(element as HTMLElement).offsetParent && element.tagName !== "BODY") {
          continue;
        }
        if (
          element.tagName === "A" &&
          base.includes(element) &&
          element.closest("tr, article, li")
        ) {
          continue;
        }

        const raw =
          (element as HTMLElement).innerText ||
          (element as HTMLInputElement).value ||
          element.getAttribute("aria-label") ||
          element.getAttribute("title") ||
          "";
        const label = raw.replace(/\s+/g, " ").trim().slice(0, 120);
        if (!label) continue;

        element.setAttribute("data-wm-item", String(index));
        items.push({ index, label });
        index += 1;
      }

      return items;
    },
    {
      selector: ITEM_SELECTOR,
      maxItems: MAX_ITEMS,
      expandPattern: EXPAND_PATTERN,
    },
  );
}

/**
 * Lists visible images large enough to carry content, such as posters.
 *
 * The index is the image's position among all `<img>` elements, so view_image
 * can resolve it again later.
 *
 * @param page Playwright page.
 * @returns Image indices with a short label.
 */
async function listImages(
  page: Page,
): Promise<Array<{ index: number; label: string }>> {
  return await page.evaluate(() => {
    const images = Array.from(document.querySelectorAll("img"));
    const out: Array<{ index: number; label: string }> = [];

    images.forEach((image, index) => {
      if (out.length >= 12) return;

      const rect = image.getBoundingClientRect();
      if (!image.offsetParent || rect.width < 80 || rect.height < 80) return;

      const alt = (image.getAttribute("alt") ?? "").replace(/\s+/g, " ").trim();
      const meaningful =
        alt.length > 0 &&
        !/^original[-_0-9a-f]/i.test(alt) &&
        !/\.(jpe?g|png|webp|avif)$/i.test(alt);

      out.push({
        index,
        label: meaningful
          ? alt.slice(0, 80)
          : `image (${Math.round(rect.width)}x${Math.round(rect.height)})`,
      });
    });

    return out;
  });
}

/**
 * Lists visible links on the page, including external booking pages.
 *
 * Links in table rows or article cards come first, and labels carry card
 * context (such as a session time) so repeated titles can be told apart.
 *
 * @param page Playwright page.
 * @returns Link labels and absolute URLs, capped and deduplicated.
 */
async function collectLinks(
  page: Page,
): Promise<Array<{ label: string; url: string }>> {
  return await page.evaluate(() => {
    const seen = new Set<string>();
    const out: Array<{ label: string; url: string }> = [];
    const all = Array.from(document.querySelectorAll("a[href]")).filter(
      (anchor) =>
        !/^#/.test(anchor.getAttribute("href") ?? "") &&
        Boolean((anchor as HTMLElement).offsetParent) &&
        !anchor.closest(
          "header, footer, nav, [role='banner'], [role='navigation'], [role='contentinfo']",
        ),
    );
    const inCards = all.filter((anchor) =>
      Boolean(anchor.closest("tr, article")),
    );
    const ordered = [
      ...inCards,
      ...all.filter((anchor) => !inCards.includes(anchor)),
    ];

    for (const anchor of ordered) {
      if (out.length >= 25) break;

      const href = (anchor as HTMLAnchorElement).href.split("#")[0];
      if (!/^https?:/i.test(href) || seen.has(href)) continue;

      const text = (
        (anchor as HTMLElement).innerText ||
        anchor.getAttribute("aria-label") ||
        ""
      )
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 80);
      if (!text) continue;

      const container = anchor.closest("tr, article, li");
      const context = container
        ? ((container as HTMLElement).innerText ?? "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 140)
        : "";
      let label = text;
      if (context) {
        const lowerContext = context.toLowerCase();
        const lowerText = text.toLowerCase();
        const remainder = lowerContext.startsWith(lowerText)
          ? context.slice(text.length).trim()
          : context;
        if (remainder && remainder.toLowerCase() !== lowerText) {
          label = `${text} — ${remainder.slice(0, 90)}`;
        }
      }

      seen.add(href);
      out.push({ label, url: href });
    }

    return out;
  });
}

/**
 * Summarises the visible page for the model.
 *
 * @param page Playwright page.
 * @returns URL, title, capped text, clickable items, visible images and links.
 */
async function snapshot(page: Page): Promise<PageSnapshot> {
  const title = await page.title();
  const trimmed = await pageText(page);

  return {
    url: page.url(),
    title,
    text: trimmed.slice(0, MAX_PAGE_CHARS),
    items: await collectItems(page),
    images: await listImages(page),
    links: await collectLinks(page),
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
 * Normalises a link for discovered-URL comparisons.
 *
 * @param value Absolute URL.
 * @returns URL without a fragment or trailing slash.
 */
function linkKey(value: string): string {
  try {
    const url = new URL(value);
    url.hash = "";
    return url.href.replace(/\/$/, "");
  } catch {
    return value;
  }
}

/**
 * Records the links returned in a snapshot so external booking links can be opened.
 *
 * @param state Tool state for this extraction.
 * @param result A tool result that may include a links array.
 */
function rememberLinks(state: ToolState, result: unknown): void {
  if (!result || typeof result !== "object") return;
  const links = (result as { links?: unknown }).links;
  if (!Array.isArray(links)) return;
  for (const link of links) {
    if (
      link &&
      typeof link === "object" &&
      typeof (link as { url?: unknown }).url === "string"
    ) {
      state.discoveredLinks.add(linkKey((link as { url: string }).url));
    }
  }
}

/**
 * Returns cached robots rules for an external origin.
 *
 * @param origin Scheme and host.
 * @param state Tool state for this extraction.
 * @returns Robots rules.
 */
async function rulesForOrigin(
  origin: string,
  state: ToolState,
): Promise<RobotsRules> {
  const cached = state.externalRules.get(origin);
  if (cached) return cached;
  const rules = await loadRobots(origin);
  state.externalRules.set(origin, rules);
  return rules;
}

/**
 * Clicks a set of items and returns only the text each click revealed.
 *
 * Items are clicked from the highest index down: opening one can insert a
 * detail row below it, which would otherwise shift the indices of later items.
 * External pages are read-only except for expandable detail controls and
 * same-site detail links that respect robots.txt.
 *
 * @param page Playwright page.
 * @param indices Item indices from the last listing.
 * @param sourceOrigin Origin of the source being extracted.
 * @param sourceRules Robots rules for the source origin.
 * @param state Tool state for this extraction.
 * @returns Per-item outcome plus the refreshed item list.
 */
async function clickItems(
  page: Page,
  indices: number[],
  sourceOrigin: string,
  sourceRules: RobotsRules,
  state: ToolState,
): Promise<unknown> {
  const ordered = [...new Set(indices)].sort((a, b) => b - a);
  const clicked: ClickOutcome[] = [];

  for (const index of ordered) {
    await collectItems(page);
    const item = page.locator(`[data-wm-item="${index}"]`).first();
    if ((await item.count()) === 0) {
      clicked.push({ index, error: "no item at that index" });
      continue;
    }

    const label = (
      (await item.innerText().catch(() => "")) ||
      (await item.getAttribute("value").catch(() => "")) ||
      ""
    )
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 100);
    const link = await item
      .evaluate((element) => {
        const anchor = element.closest("a");
        const href = anchor ? (anchor as HTMLAnchorElement).href : null;
        return href && /^https?:/i.test(href) ? href : null;
      })
      .catch(() => null);
    const pageOrigin = new URL(page.url()).origin;
    let blocked: string | null = null;

    if (pageOrigin !== sourceOrigin) {
      if (!EXPAND_CONTROL_PATTERN.test(label)) {
        if (link) {
          try {
            const target = new URL(link);
            if (target.origin !== pageOrigin) {
              blocked = "external pages are read-only; only details on this page can be read";
            } else if (EXTERNAL_BLOCKED_PATH.test(target.pathname)) {
              blocked = "that link may start a booking flow; not following it";
            } else {
              const targetRules = await rulesForOrigin(target.origin, state);
              if (!targetRules.canFetch(`${target.pathname}${target.search}`)) {
                blocked = `robots.txt disallows ${target.pathname}`;
              }
            }
          } catch {
            blocked = "that link is not a valid URL";
          }
        } else {
          blocked = "external pages are read-only; only expandable details can be clicked";
        }
      }
    } else if (link) {
      try {
        const target = new URL(link);
        if (target.origin !== sourceOrigin) {
          blocked =
            "external links must be opened with open_url using the URL from the links list";
        } else if (!sourceRules.canFetch(`${target.pathname}${target.search}`)) {
          blocked = `robots.txt disallows ${target.pathname}`;
        }
      } catch {
        blocked = "that link is not a valid URL";
      }
    }

    if (blocked) {
      clicked.push({ index, label, error: blocked, changed: false });
      continue;
    }

    const before = await pageText(page);

    try {
      await item.click({ timeout: 4_000 });
    } catch {
      await page.keyboard.press("Escape").catch(() => {});
      await item.click({ timeout: 4_000 }).catch(() => {});
    }

    const after = await waitForTextChange(page, before);
    const panel = await visiblePanelText(page);
    const details = (panel || textDelta(before, after)).slice(0, MAX_DETAIL_CHARS);

    clicked.push({ index, label, details, changed: details.length > 0 });
  }

  clicked.sort((a, b) => a.index - b.index);
  const current = await snapshot(page);

  return {
    url: current.url,
    clicked,
    items: current.items,
    links: current.links,
  };
}

/**
 * Resolves an image index to its current source URL.
 *
 * @param page Playwright page.
 * @param index Position among all `<img>` elements.
 * @returns Absolute URL, or null when the image is missing or hidden.
 */
async function imageSourceAt(page: Page, index: number): Promise<string | null> {
  return await page.evaluate((position: number) => {
    const image = document.querySelectorAll("img")[position] as
      | HTMLImageElement
      | undefined;
    if (!image || !image.offsetParent) return null;
    return image.currentSrc || image.src || null;
  }, index);
}

/**
 * Downloads an image and converts it to a JPEG data URL for the model.
 *
 * @param src Absolute image URL.
 * @returns Data URL.
 * @throws When the download fails or the image is too large.
 */
async function imageAsDataUrl(src: string): Promise<string> {
  const response = await fetch(src, {
    signal: AbortSignal.timeout(30_000),
    headers: { "user-agent": USER_AGENT },
  });
  if (!response.ok) throw new Error(`image fetch failed: ${response.status}`);

  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.byteLength > 8 * 1024 * 1024) throw new Error("image too large");

  const jpeg = await sharp(bytes)
    .rotate()
    .resize({ width: 1100, withoutEnlargement: true })
    .jpeg({ quality: 82 })
    .toBuffer();

  return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
}

/**
 * Scrolls through the page and back to the top.
 *
 * Some pages only load content or images when they enter the viewport, or
 * reveal elements (opacity 0 to 1) on scroll; reading the DOM without
 * scrolling would miss them or treat them as invisible.
 *
 * @param page Playwright page.
 */
async function scrollThroughPage(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const step = Math.max(300, Math.floor(window.innerHeight * 0.8));

    let y = 0;
    let bottomPasses = 0;

    for (let pass = 0; pass < 25; pass += 1) {
      const height = document.documentElement.scrollHeight;
      window.scrollTo(0, y);
      await new Promise((resolve) => setTimeout(resolve, 120));

      if (y + window.innerHeight >= height - 2) {
        bottomPasses += 1;
        if (bottomPasses >= 2) break;
      } else {
        bottomPasses = 0;
      }

      y = Math.min(y + step, document.documentElement.scrollHeight);
    }

    window.scrollTo(0, 0);
    await new Promise((resolve) => setTimeout(resolve, 100));
  });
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
  const toolState: ToolState = {
    discoveredLinks: new Set<string>(),
    externalRules: new Map<string, RobotsRules>(),
    externalOpens: 0,
  };
  const channel = process.env.WM_BROWSER_CHANNEL?.trim();

  const browser =
    provided ??
    (await chromium.launch({
      args: ["--no-sandbox"],
      ...(channel ? { channel } : {}),
    }));

  const page = await browser.newPage({ userAgent: USER_AGENT });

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
            records: parseAgentRecords(
              typeof message.content === "string" ? message.content : "",
            ),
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

      const pendingImages: string[] = [];
      for (const call of message.tool_calls) {
        const attachments: string[] = [];
        const result = await runTool(
          page,
          origin,
          rules,
          toolState,
          call,
          attachments,
        );
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: JSON.stringify(result).slice(0, MAX_TOOL_CHARS),
        });
        pendingImages.push(...attachments);
      }

      if (pendingImages.length > 0) {
        messages.push({
          role: "user",
          content: [
            {
              type: "text",
              text: "Image from view_image — read the text printed in it:",
            },
            ...pendingImages.slice(0, 4).map((url) => ({
              type: "image_url" as const,
              image_url: { url },
            })),
          ],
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
 * @param state Tool state for this extraction.
 * @param call Tool call from the model.
 * @param attachments Receives image data URLs.
 * @returns Tool result for the conversation.
 */
async function runTool(
  page: Page,
  origin: string,
  rules: RobotsRules,
  state: ToolState,
  call: ToolCall,
  attachments: string[] = [],
): Promise<unknown> {
  let args: Record<string, unknown>;
  try {
    args = JSON.parse(call.function.arguments || "{}") as Record<string, unknown>;
  } catch {
    return { error: "arguments were not valid JSON" };
  }

  try {
    if (call.function.name === "open_url") {
      let url: URL;
      try {
        url = new URL(String(args.url ?? ""));
      } catch {
        return { error: "url must be an absolute http(s) URL" };
      }
      if (!/^https?:$/.test(url.protocol)) {
        return { error: "url must be an absolute http(s) URL" };
      }

      const path = `${url.pathname}${url.search}`;
      if (url.origin === origin) {
        if (!rules.canFetch(path)) {
          return { error: `robots.txt disallows ${url.pathname}` };
        }
      } else {
        if (!state.discoveredLinks.has(linkKey(url.href))) {
          return {
            error:
              "only links listed in the page snapshot may be opened; use the URL from the links list",
          };
        }
        if (EXTERNAL_BLOCKED_PATH.test(url.pathname)) {
          return {
            error: "that link looks like part of a booking flow and will not be opened",
          };
        }
        if (state.externalOpens >= MAX_EXTERNAL_OPENS) {
          return {
            error:
              "external link limit reached; return the records with the details you already have",
          };
        }
        const externalRules = await rulesForOrigin(url.origin, state);
        if (!externalRules.canFetch(path)) {
          return { error: `robots.txt disallows ${url.pathname}` };
        }
        state.externalOpens += 1;
      }

      await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 45_000 });
      await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
      await scrollThroughPage(page);
      await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
      await page.waitForTimeout(CLICK_WAIT_MS);
      const current = await snapshot(page);
      rememberLinks(state, current);
      return current;
    }

    if (call.function.name === "click_item") {
      const index = Number(args.index);
      if (!Number.isInteger(index) || index < 0) {
        return { error: "index must be a non-negative integer" };
      }
      const result = await clickItems(page, [index], origin, rules, state);
      rememberLinks(state, result);
      return result;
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
      const result = await clickItems(page, indices, origin, rules, state);
      rememberLinks(state, result);
      return result;
    }

    if (call.function.name === "view_image") {
      const index = Number(args.index);
      if (!Number.isInteger(index) || index < 0) {
        return { error: "index must be a non-negative integer" };
      }

      const src = await imageSourceAt(page, index);
      if (!src) return { error: "no image at that index" };

      attachments.push(await imageAsDataUrl(src));
      return { shown: true, note: "The image follows in the next message." };
    }

    if (call.function.name === "read_page") {
      const current = await snapshot(page);
      rememberLinks(state, current);
      return current;
    }

    return { error: `unknown tool ${call.function.name}` };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message.slice(0, 300) : "tool failed",
    };
  }
}
