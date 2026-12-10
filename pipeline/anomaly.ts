/** A drop this large versus the previous run is treated as suspicious. */
export const DROP_THRESHOLD = 0.2;

/**
 * Decides whether a run published far fewer records than the previous one.
 *
 * A source being retired or a genuine cleanup can shrink the dataset, but a
 * sudden 20%+ drop usually means the extractor broke, the site changed shape,
 * or the fetch returned an error page.
 *
 * @param previous Published count from the previous run, 0 when unknown.
 * @param current Published count from this run.
 * @param threshold Fractional drop that counts as suspicious.
 * @returns True when the run should be treated as anomalous.
 */
export function isSignificantDrop(
  previous: number,
  current: number,
  threshold: number = DROP_THRESHOLD,
): boolean {
  if (!Number.isFinite(previous) || previous <= 0) return false;
  return current < previous * (1 - threshold);
}
