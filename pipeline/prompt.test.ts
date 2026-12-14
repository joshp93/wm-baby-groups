import assert from "node:assert/strict";
import test from "node:test";
import { RECORD_CONTRACT, buildPrompt } from "./prompt";
import type { SourceConfig } from "./sources";

const SOURCE: SourceConfig = {
  id: "example",
  name: "Example Source",
  description: "Example page",
  url: "https://example.org/services/",
  type: "image-flyer",
  extractor: "agent",
  enabled: true,
};

test("names every field the schema requires", () => {
  for (const field of [
    "sourceRef",
    "title",
    "venueName",
    "addressLines",
    "postcode",
    "schedule",
    "termTimeOnly",
    "ages",
    "price",
    "confidence",
    "needsReview",
    "reviewReasons",
    "evidence",
  ]) {
    assert.ok(RECORD_CONTRACT.includes(`"${field}"`), `contract missing ${field}`);
  }
});

test("explains the nullable and alternative shapes", () => {
  assert.ok(RECORD_CONTRACT.includes("slotsByDay"));
  assert.ok(RECORD_CONTRACT.includes('"date"'));
  assert.ok(RECORD_CONTRACT.includes("48 months"));
  assert.ok(RECORD_CONTRACT.includes("null"));
  assert.ok(/never a string/i.test(RECORD_CONTRACT));
});

test("includes the source, the contract and the document", () => {
  const prompt = buildPrompt(SOURCE, "Baby Club is on Mondays");

  assert.ok(prompt.includes("Example Source"));
  assert.ok(prompt.includes(SOURCE.url));
  assert.ok(prompt.includes(RECORD_CONTRACT));
  assert.ok(prompt.trimEnd().endsWith("Baby Club is on Mondays"));
});

