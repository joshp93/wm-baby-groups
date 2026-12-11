import { chromium } from "playwright-core";
import type { SourceConfig } from "../sources";
import { parseChangesDialog } from "./changes-dialog";
import type { ExtractionResult, ExtractedRecord, SkippedRow } from "./types";

const ROW = "tr.slct-row";
const DIALOG = '[role="dialog"], .modal, .offcanvas';

interface Options {
  /** Stop after this many rows, for probes. */
  maxRows?: number;
}

/**
 * Opens the first dialog that looks like a course detail panel.
 *
 * The page renders several dialog containers, most of them empty, so the text
 * is used to pick the right one.
 *
 * @param page Playwright page.
 * @returns Dialog text, or an empty string.
 */
async function readDialog(page: import("playwright-core").Page): Promise<string> {
  const dialogs = page.locator(DIALOG);
  const count = await dialogs.count();

  for (let index = 0; index < count; index += 1) {
    const text = await dialogs.nth(index).innerText().catch(() => "");
    if (text.includes("Course Details")) return text.trim();
  }

  return "";
}

/**
 * Closes the open dialog and waits for the backdrop to go.
 *
 * @param page Playwright page.
 */
async function closeDialog(page: import("playwright-core").Page): Promise<void> {
  await page.keyboard.press("Escape").catch(() => {});
  await page.waitForTimeout(350);

  const open = await page.locator(`${DIALOG}:visible`).count();
  if (open > 0) {
    await page
      .locator('button:has-text("Close"), button.btn-close')
      .first()
      .click({ timeout: 2000 })
      .catch(() => {});
    await page.waitForTimeout(300);
  }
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

      await row.click();
      await page.waitForTimeout(500);

      const dialogText = await readDialog(page);
      await closeDialog(page);

      if (!dialogText) {
        skipped.push({
          sourceRef: `${source.id}#${index}`,
          reason: "no detail dialog",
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


