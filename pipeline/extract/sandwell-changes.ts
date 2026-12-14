import { chromium } from "playwright-core";
import type { SourceConfig } from "../sources";
import { hasPostcode, parseChangesDialog } from "./changes-dialog";
import type { ExtractionResult, ExtractedRecord, SkippedRow } from "./types";

const ROW = "tr.slct-row";
const DIALOG = '[role="dialog"], .modal, .offcanvas';
const DIALOG_TIMEOUT_MS = 10_000;
const DIALOG_POLL_MS = 100;

interface Options {
  /** Stop after this many rows, for probes. */
  maxRows?: number;
}

/**
 * Waits for the detail panel for a specific row and returns its text.
 *
 * The page reuses one panel and refills it after a row click, so between clicks
 * it still holds the previous row's details. A panel is only accepted once it
 * carries the row's own title and its header block has finished rendering.
 *
 * @param page Playwright page.
 * @param title Session title taken from the row.
 * @returns Dialog text, or an empty string.
 */
async function readDialog(
  page: import("playwright-core").Page,
  title: string,
): Promise<string> {
  const deadline = Date.now() + DIALOG_TIMEOUT_MS;

  do {
    const dialogs = page.locator(`${DIALOG}:visible`);
    const count = await dialogs.count();

    for (let index = 0; index < count; index += 1) {
      const raw = await dialogs.nth(index).innerText().catch(() => "");
      // The panel mixes regular and non-breaking spaces between runs, so both
      // sides are flattened before matching.
      const text = raw.replace(/\s+/g, " ").trim();
      if (
        text.includes("Course Details") &&
        text.includes(title) &&
        (/Available to /i.test(text) || hasPostcode(text))
      ) {
        return text;
      }
    }

    await page.waitForTimeout(DIALOG_POLL_MS);
  } while (Date.now() < deadline);

  if (process.env.WM_DIALOG_DEBUG) {
    const texts = await page.locator(`${DIALOG}:visible`).allInnerTexts();
    console.log(
      `  dialog debug: expected ${JSON.stringify(title.slice(0, 40))}; visible: ` +
        texts.map((t) => JSON.stringify(t.replace(/\s+/g, " ").slice(0, 60))).join(" | "),
    );
  }

  return "";
}

/**
 * Strips the leading day and date from a row, leaving the session title.
 *
 * @param rowText Row text, e.g. `12 Tue Paediatric First Aid Awareness`.
 * @returns The title, e.g. `Paediatric First Aid Awareness`.
 */
function titleFromRow(rowText: string): string {
  return rowText.replace(/^\d{1,2}\s+[A-Za-z]{3}\s+/, "").trim();
}

/**
 * Extracts activities from a Changes section by opening each row's detail
 * dialog. The list itself carries only a date and a title; the dialog has the
 * venue, postcode, time, ages and description.
 *
 * @param source Source registry entry, pointing at a section page.
 * @param options Row cap for probes.
 * @returns Records plus rows that could not be read.
 */
export async function extractSandwellChanges(
  source: SourceConfig,
  options: Options = {},
): Promise<ExtractionResult> {
  // Locally there is no bundled Chromium, so WM_BROWSER_CHANNEL=chrome reuses
  // the installed one. The container uses the image's own browser.
  const channel = process.env.WM_BROWSER_CHANNEL?.trim();
  const browser = await chromium.launch({
    args: ["--no-sandbox"],
    ...(channel ? { channel } : {}),
  });

  try {
    const page = await browser.newPage({
      userAgent: "wm-baby-groups/0.1 (+https://github.com/joshp93/wm-baby-groups)",
    });

    await page.goto(source.url, { waitUntil: "domcontentloaded", timeout: 60_000 });

    // A section can legitimately have no rows yet (between programmes).
    const appeared = await page
      .waitForSelector(ROW, { timeout: 15_000 })
      .then(() => true)
      .catch(() => false);

    if (!appeared) {
      console.log(`  ${source.id}: no rows listed`);
      return { records: [], skipped: [] };
    }

    await page.waitForTimeout(2500);

    const rows = await page.locator(ROW).count();
    const limit = Math.min(rows, options.maxRows ?? rows);

    console.log(`  ${source.id}: ${rows} rows, reading ${limit}`);

    const records: ExtractedRecord[] = [];
    const skipped: SkippedRow[] = [];

    for (let index = 0; index < limit; index += 1) {
      const row = page.locator(ROW).nth(index);
      const rowText = (await row.innerText()).replace(/\s+/g, " ").trim();
      const title = titleFromRow(rowText);

      let dialogText = "";
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        await row.click();
        dialogText = await readDialog(page, title);
        if (dialogText) break;
      }

      // The portal queues a server round trip per click; giving it a moment
      // before the next one keeps the panel in step with the table.
      await page.waitForTimeout(350);

      if (!dialogText) {
        skipped.push({
          sourceRef: `${source.id}#${index}`,
          reason: "no detail dialog",
          detail: rowText,
        });
        continue;
      }

      // Online sessions print no venue or postcode; they need their own view
      // before they can be published as map records.
      if (!hasPostcode(dialogText)) {
        skipped.push({
          sourceRef: `${source.id}#${index}`,
          reason: "online session, no venue postcode",
          detail: rowText,
        });
        continue;
      }

      const session = parseChangesDialog(dialogText);
      if (!session) {
        skipped.push({
          sourceRef: `${source.id}#${index}`,
          reason: "unreadable dialog",
          detail: rowText,
        });
        continue;
      }

      records.push({
        sourceRef: `${source.id}#${session.date}#${session.title}`,
        title: session.title,
        category: source.name,
        description: session.description,
        venueName: session.venueName,
        addressLines: session.addressLines,
        postcode: session.postcode,
        schedule: {
          days: [],
          slots: [{ start: session.start, end: session.end }],
          oneOff: `${session.date}T${session.start}`,
        },
        termTimeOnly: false,
        ages: session.ages,
        bookingUrl: source.url,
        price: { label: "Free", isFree: true },
        confidence: 0.9,
        needsReview: false,
        reviewReasons: [],
        evidence: {
          dialog: dialogText.replace(/\s+/g, " ").slice(0, 400),
        },
      });
    }

    return { records, skipped };
  } finally {
    await browser.close();
  }
}


