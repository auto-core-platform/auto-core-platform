import { ConflictException } from '@nestjs/common';
import { isRetryableTransactionError } from '../common/prisma/is-retryable-transaction-error.js';

/**
 * Re-runs a transaction when Postgres aborts it with a retryable error
 * (serialization conflict, deadlock, pool timeout). Each attempt re-reads state
 * inside the transaction body. After the last failed attempt a generic 409 is thrown.
 */
export async function runSerializableWithRetry<T>(
  run: () => Promise<T>,
  maxAttempts = 3,
  exhaustedMessage = 'Attendance was changed concurrently, please retry',
): Promise<T> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (!isRetryableTransactionError(error)) {
        throw error;
      }
    }
  }
  throw new ConflictException(exhaustedMessage);
}
