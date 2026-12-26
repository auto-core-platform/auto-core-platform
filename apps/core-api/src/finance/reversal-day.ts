import { BadRequestException } from '@nestjs/common';
import { viennaToday } from './receivables/receivables-bucket.js';

/**
 * AUT-4612: the booking day of a reversal as start of day UTC. Today unless the user names an earlier day, which may
 * not lie before the day of a reversed payment. The period lock is checked against this day by the caller.
 */
export function resolveReversalDay(
  requested: string | undefined,
  paymentDays: readonly string[],
  today: string = viennaToday(),
): Date {
  if (
    requested !== undefined &&
    (requested > today || paymentDays.some((day) => requested < day))
  ) {
    throw new BadRequestException({
      code: 'REVERSAL_DATE_INVALID',
      message:
        'The reversal day must not be before the payment or in the future.',
    });
  }
  return new Date(`${requested ?? today}T00:00:00.000Z`);
}
