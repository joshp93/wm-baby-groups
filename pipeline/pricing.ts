import type { TokenUsage } from "./extract/types";

/**
 * DeepSeek V4.1 Flash list prices in US dollars per million tokens, split by
 * the provider's peak and off-peak windows (peak is 01:00–04:00 and 06:00–10:00
 * UTC, Monday to Friday; Chinese public holidays are not modelled). Off-peak is
 * half of peak.
 */
const RATES = {
  peak: { input: 0.3, cachedInput: 0.006, output: 1.2 },
  offPeak: { input: 0.15, cachedInput: 0.003, output: 0.6 },
};

/**
 * Reads a per-million rate from the environment.
 *
 * When set, the variable overrides that component for both peak and off-peak.
 *
 * @param name Environment variable.
 * @param fallback Default rate.
 * @returns The rate, or the default when unset or invalid.
 */
function rate(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

/**
 * Reports whether a moment falls inside the provider's peak window.
 *
 * @param at Instant to test.
 * @returns True during peak pricing.
 */
export function isPeakTime(at: Date = new Date()): boolean {
  const day = at.getUTCDay();
  if (day === 0 || day === 6) return false;

  const hour = at.getUTCHours() + at.getUTCMinutes() / 60;
  return (hour >= 1 && hour < 4) || (hour >= 6 && hour < 10);
}

/**
 * Estimates the model cost of one extraction.
 *
 * Cached and uncached prompt tokens are priced separately because the provider
 * reports them separately; when it does not, all prompt tokens count as
 * uncached.
 *
 * @param usage Token counts for the run.
 * @param at Time of the call, for peak/off-peak pricing.
 * @returns Estimated cost in US dollars.
 */
export function estimateCostUsd(
  usage: TokenUsage,
  at: Date = new Date(),
): number {
  const defaults = isPeakTime(at) ? RATES.peak : RATES.offPeak;

  const input = rate("WM_PRICE_INPUT_PER_M", defaults.input);
  const cachedInput = rate(
    "WM_PRICE_CACHED_INPUT_PER_M",
    defaults.cachedInput,
  );
  const output = rate("WM_PRICE_OUTPUT_PER_M", defaults.output);

  const cached = Math.max(0, usage.cacheHitTokens);
  const uncached =
    usage.cacheMissTokens > 0
      ? usage.cacheMissTokens
      : Math.max(0, usage.promptTokens - cached);

  return (
    (uncached / 1_000_000) * input +
    (cached / 1_000_000) * cachedInput +
    (usage.completionTokens / 1_000_000) * output
  );
}
