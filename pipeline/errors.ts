/**
 * Exit code for a deterministic failure: retrying the same run cannot fix it,
 * so Cloud Run should not retry the task.
 */
export const EXIT_PERMANENT = 2;

/**
 * A failure that will recur on retry: robots disallows, invalid model output,
 * a data anomaly, or bad configuration.
 */
export class PermanentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermanentError";
  }
}

/**
 * Wraps a message as a deterministic failure.
 *
 * @param message What went wrong.
 * @returns A PermanentError.
 */
export function permanent(message: string): PermanentError {
  return new PermanentError(message);
}

/**
 * Reports whether an error is deterministic.
 *
 * @param error Caught value.
 * @returns True when the run should not be retried.
 */
export function isPermanent(error: unknown): boolean {
  return error instanceof PermanentError;
}
