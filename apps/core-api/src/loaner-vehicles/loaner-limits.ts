import { applyDecorators } from '@nestjs/common';
import { Max } from 'class-validator';

/** Largest daily rate of a loaner vehicle, in cents (1,000.00). */
export const MAX_LOANER_DAILY_RATE_CENTS = 100_000;
/** Largest loaner cost charged at return, in cents (100,000.00). */
export const MAX_LOANER_FEE_CENTS = 10_000_000;
/** Largest odometer reading, in km. */
export const MAX_LOANER_ODOMETER_KM = 9_999_999;

export const LOANER_DAILY_RATE_TOO_LARGE = 'LOANER_DAILY_RATE_TOO_LARGE';
export const LOANER_FEE_TOO_LARGE = 'LOANER_FEE_TOO_LARGE';
export const LOANER_ODOMETER_TOO_LARGE = 'LOANER_ODOMETER_TOO_LARGE';

/**
 * Caps a loaner number at `max`. The 400 carries `code` and a `field_issues` entry naming the field
 * (see `createGlobalValidationPipe`), so the form can show it at the field.
 */
function MaxCoded(max: number, code: string): PropertyDecorator {
  return applyDecorators(
    Max(max, {
      message: '$property is too large',
      context: { summary: code, code },
    }),
  );
}

export const MaxLoanerDailyRate = (): PropertyDecorator =>
  MaxCoded(MAX_LOANER_DAILY_RATE_CENTS, LOANER_DAILY_RATE_TOO_LARGE);
export const MaxLoanerFee = (): PropertyDecorator =>
  MaxCoded(MAX_LOANER_FEE_CENTS, LOANER_FEE_TOO_LARGE);
export const MaxLoanerOdometer = (): PropertyDecorator =>
  MaxCoded(MAX_LOANER_ODOMETER_KM, LOANER_ODOMETER_TOO_LARGE);
