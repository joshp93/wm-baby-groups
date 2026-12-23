import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";

const OUT = process.env.SHOT_DIR ?? "C:/Users/Joshu/AppData/Local/Temp/opencode/wm-shots";
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
mkdirSync(OUT, { recursive: true });

const messages = [];
const errors = [];

const browser = await chromium.launch({
  channel: "chrome",
  args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
});

async function waitForServer() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(BASE);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("server never came up");
}

async function newPage(width, height, mobile) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 2,
    isMobile: mobile,
    hasTouch: mobile,
  });
  const page = await context.newPage();
  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.type() === "warning") {
      messages.push(`[${msg.type()}] ${msg.text()}`);
    }
  });
  page.on("pageerror", (err) => errors.push(String(err)));
  return { context, page };
}

await waitForServer();

const desktop = await newPage(1440, 900, false);
await desktop.page.goto(BASE, { waitUntil: "domcontentloaded" });
await desktop.page.waitForTimeout(3500);
await desktop.page.screenshot({ path: `${OUT}/01-desktop.png` });

const countLabel = await desktop.page
  .locator("p:visible", { hasText: "listings in the next two weeks" })
  .first()
  .innerText();
console.log("desktop count:", countLabel.replace(/\s+/g, " "));

await desktop.page.locator("aside li button").first().click();
await desktop.page.waitForTimeout(1200);
await desktop.page.screenshot({ path: `${OUT}/02-desktop-detail.png` });

await desktop.page.getByRole("button", { name: "Free only" }).click();
await desktop.page.waitForTimeout(600);
const freeLabel = await desktop.page
  .locator("p:visible", { hasText: "listings in the next two weeks" })
  .first()
  .innerText();
console.log("free only count:", freeLabel.replace(/\s+/g, " "));
await desktop.page.screenshot({ path: `${OUT}/03-desktop-free.png` });

await desktop.context.close();

const mobile = await newPage(390, 844, true);
await mobile.page.goto(BASE, { waitUntil: "domcontentloaded" });
await mobile.page.waitForTimeout(3000);
await mobile.page.screenshot({ path: `${OUT}/04-mobile.png` });

await mobile.page.getByRole("button", { name: /Show list/ }).click();
await mobile.page.waitForTimeout(600);
await mobile.page.screenshot({ path: `${OUT}/05-mobile-list.png` });

await mobile.page.locator("ul li button:visible").first().click();
await mobile.page.waitForTimeout(1200);
await mobile.page.screenshot({ path: `${OUT}/06-mobile-detail.png` });
await mobile.context.close();

const kmlResponse = await fetch(`${BASE}/listings.kml`);
const kml = await kmlResponse.text();
console.log(
  "kml:",
  kmlResponse.status,
  `${Math.round(kml.length / 1024)}kb`,
  "placemarks:",
  (kml.match(/<Placemark>/g) ?? []).length,
  "excludes needs_review:",
  !kml.includes("Toddler Music Makers"),
);

console.log("\nconsole messages:");
for (const message of [...new Set(messages)]) console.log(" -", message.slice(0, 400));
console.log("\npage errors:");
for (const error of [...new Set(errors)]) console.log(" -", error.slice(0, 400));

await browser.close();
console.log("\nshots in", OUT);

