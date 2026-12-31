import { isRetryableTransactionError } from './is-retryable-transaction-error.js';

/** For a transaction with up to 1,000 lines. */
export const LONG_TRANSACTION = { maxWait: 10_000, timeout: 30_000 };

/** No new attempt after this time: the browser would not wait for it. */
export const LAST_ATTEMPT_START_MS = 40_000;

/**
 * Re-runs a whole transaction when Postgres aborts it with a retryable error (serialization conflict,
 * deadlock, pool timeout). `run` must read its state again on every attempt. After the last failed
 * attempt the error of `onExhausted` is thrown, and also when a repeat would start later than `lastAttemptStartMs`
 * after the call.
 */
export async function runWithTransactionRetry<T>(
  run: () => Promise<T>,
  options: {
    maxAttempts?: number;
    lastAttemptStartMs?: number;
    onExhausted: () => Error;
  },
): Promise<T> {
  const {
    maxAttempts = 3,
    lastAttemptStartMs = Infinity,
    onExhausted,
  } = options;
  const startedAt = Date.now();
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (attempt > 1 && Date.now() - startedAt > lastAttemptStartMs) break;
    try {
      return await run();
    } catch (error) {
      if (!isRetryableTransactionError(error)) {
        throw error;
      }
    }
  }
  throw onExhausted();
}
