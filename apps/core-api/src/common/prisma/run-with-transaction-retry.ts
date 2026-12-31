import { isRetryableTransactionError } from './is-retryable-transaction-error.js';

/**
 * Re-runs a whole transaction when Postgres aborts it with a retryable error (serialization conflict,
 * deadlock, pool timeout). `run` must read its state again on every attempt. After the last failed
 * attempt the error of `onExhausted` is thrown.
 */
export async function runWithTransactionRetry<T>(
  run: () => Promise<T>,
  options: { maxAttempts?: number; onExhausted: () => Error },
): Promise<T> {
  const { maxAttempts = 3, onExhausted } = options;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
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
