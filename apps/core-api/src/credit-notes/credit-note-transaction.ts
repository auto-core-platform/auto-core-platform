import { ConflictException } from '@nestjs/common';
import { LAST_ATTEMPT_START_MS } from '../common/prisma/run-with-transaction-retry.js';

export function creditNoteConcurrent(): ConflictException {
  return new ConflictException({
    code: 'CREDIT_NOTE_CONCURRENT',
    message:
      'Someone else is working on this document right now. Please send again.',
  });
}

/** How issuing and reversing a credit note repeat after a deadlock (AUT-4541). */
export const CREDIT_NOTE_RETRY = {
  onExhausted: creditNoteConcurrent,
  lastAttemptStartMs: LAST_ATTEMPT_START_MS,
};
