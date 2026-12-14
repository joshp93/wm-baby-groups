import assert from "node:assert/strict";
import test from "node:test";
import { estimateCostUsd, isPeakTime } from "./pricing";

const close = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

const OFF_PEAK = new Date("2026-12-14T22:00:00Z");
const PEAK = new Date("2026-12-14T07:00:00Z");

test("prices uncached, cached and output tokens separately at off-peak rates", () => {
  close(
    estimateCostUsd(
      {
        promptTokens: 1_000_000,
        completionTokens: 1_000_000,
        cacheHitTokens: 200_000,
        cacheMissTokens: 800_000,
      },
      OFF_PEAK,
    ),
    0.8 * 0.15 + 0.2 * 0.003 + 0.6,
  );
});

test("prices peak hours at twice the off-peak rate", () => {
  close(
    estimateCostUsd(
      {
        promptTokens: 1_000_000,
        completionTokens: 1_000_000,
        cacheHitTokens: 200_000,
        cacheMissTokens: 800_000,
      },
      PEAK,
    ),
    0.8 * 0.3 + 0.2 * 0.006 + 1.2,
  );
});

test("treats an unreported cache split as uncached", () => {
  close(
    estimateCostUsd(
      {
        promptTokens: 1_000_000,
        completionTokens: 0,
        cacheHitTokens: 0,
        cacheMissTokens: 0,
      },
      OFF_PEAK,
    ),
    0.15,
  );
});

test("detects the weekday peak windows in UTC", () => {
  assert.equal(isPeakTime(new Date("2026-12-13T07:00:00Z")), false);
  assert.equal(isPeakTime(new Date("2026-12-14T00:59:00Z")), false);
  assert.equal(isPeakTime(new Date("2026-12-14T01:00:00Z")), true);
  assert.equal(isPeakTime(new Date("2026-12-14T03:59:00Z")), true);
  assert.equal(isPeakTime(new Date("2026-12-14T04:00:00Z")), false);
  assert.equal(isPeakTime(new Date("2026-12-14T05:59:00Z")), false);
  assert.equal(isPeakTime(new Date("2026-12-14T06:00:00Z")), true);
  assert.equal(isPeakTime(new Date("2026-12-14T09:59:00Z")), true);
  assert.equal(isPeakTime(new Date("2026-12-14T10:00:00Z")), false);
  assert.equal(isPeakTime(new Date("2026-12-18T07:00:00Z")), true);
  assert.equal(isPeakTime(new Date("2026-12-19T07:00:00Z")), false);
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
      estimateCostUsd(
        {
          promptTokens: 1_000_000,
          completionTokens: 1_000_000,
          cacheHitTokens: 0,
          cacheMissTokens: 1_000_000,
        },
        PEAK,
      ),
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
