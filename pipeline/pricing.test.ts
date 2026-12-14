import assert from "node:assert/strict";
import test from "node:test";
import { estimateCostUsd } from "./pricing";

const close = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

test("prices uncached, cached and output tokens separately", () => {
  close(
    estimateCostUsd({
      promptTokens: 1_000_000,
      completionTokens: 1_000_000,
      cacheHitTokens: 200_000,
      cacheMissTokens: 800_000,
    }),
    0.8 * 0.27 + 0.2 * 0.07 + 1.1,
  );
});

test("treats an unreported cache split as uncached", () => {
  close(
    estimateCostUsd({
      promptTokens: 1_000_000,
      completionTokens: 0,
      cacheHitTokens: 0,
      cacheMissTokens: 0,
    }),
    0.27,
  );
});

test("honours per-million overrides from the environment", () => {
  const before = {
    input: process.env.WM_PRICE_INPUT_PER_M,
    output: process.env.WM_PRICE_OUTPUT_PER_M,
  };

  process.env.WM_PRICE_INPUT_PER_M = "1";
  process.env.WM_PRICE_OUTPUT_PER_M = "2";

  try {
    close(
      estimateCostUsd({
        promptTokens: 1_000_000,
        completionTokens: 1_000_000,
        cacheHitTokens: 0,
        cacheMissTokens: 1_000_000,
      }),
      3,
    );
  } finally {
    for (const [key, value] of [
      ["WM_PRICE_INPUT_PER_M", before.input],
      ["WM_PRICE_OUTPUT_PER_M", before.output],
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
