import assert from "node:assert/strict";
import test from "node:test";
import { rulesFromText } from "./robots";

const BCHC = `
User-agent: *
crawl-delay: 10
Disallow: /*?*
Disallow: /*/day-*/month-*/year-*
Disallow: /page-1*
Disallow: /download/doc
`;

test("allows a clean path and blocks query strings", () => {
  const rules = rulesFromText(BCHC);

  assert.equal(rules.canFetch("/bfs-hubs"), true);
  assert.equal(rules.canFetch("/bfs-hubs?page=2"), false);
  assert.equal(rules.crawlDelayMs, 10_000);
});

test("treats ? as a literal character in patterns", () => {
  const rules = rulesFromText("User-agent: *\nDisallow: /*?*");
  assert.equal(rules.canFetch("/bfs-hubs"), true);
  assert.equal(rules.canFetch("/anything?x=1"), false);
});

test("blocks a specific path prefix", () => {
  const rules = rulesFromText(BCHC);
  assert.equal(rules.canFetch("/page-1-of-10"), false);
  assert.equal(rules.canFetch("/page-2-of-10"), true);
  assert.equal(rules.canFetch("/download/doc/thing"), false);
});

test("lets a matching agent group override the wildcard", () => {
  const rules = rulesFromText(
    [
      "User-agent: *",
      "Disallow: /",
      "",
      "User-agent: wm-baby-groups",
      "Disallow: /private",
    ].join("\n"),
    "wm-baby-groups/0.1 (+https://example.org)",
  );

  assert.equal(rules.canFetch("/public"), true);
  assert.equal(rules.canFetch("/private/page"), false);
});

test("allows everything when no rules are published", () => {
  const rules = rulesFromText("");
  assert.equal(rules.canFetch("/anything"), true);
  assert.equal(rules.crawlDelayMs, 0);
});
