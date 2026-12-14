import type { TokenUsage } from "./extract/types";

/**
 * Default rates in US dollars per million tokens. The provider bills in
 * dollars, so runs are costed in dollars; override with the environment when
 * the tariff changes.
 */
const DEFAULTS = {
  input: 0.27,
  cachedInput: 0.07,
  output: 1.1,
};

/**
 * Reads a per-million rate from the environment.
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
 * Estimates the model cost of one extraction.
 *
 * Cached and uncached prompt tokens are priced separately because the provider
 * reports them separately; when it does not, all prompt tokens count as
 * uncached.
 *
 * @param usage Token counts for the run.
 * @returns Estimated cost in US dollars.
 */
export function estimateCostUsd(usage: TokenUsage): number {
  const cached = Math.max(0, usage.cacheHitTokens);
  const uncached =
    usage.cacheMissTokens > 0
      ? usage.cacheMissTokens
      : Math.max(0, usage.promptTokens - cached);

  return (
    (uncached / 1_000_000) * rate("WM_PRICE_INPUT_PER_M", DEFAULTS.input) +
    (cached / 1_000_000) * rate("WM_PRICE_CACHED_INPUT_PER_M", DEFAULTS.cachedInput) +
    (usage.completionTokens / 1_000_000) * rate("WM_PRICE_OUTPUT_PER_M", DEFAULTS.output)
  );
}
