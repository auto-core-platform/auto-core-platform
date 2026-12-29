import { loanerRateReasonRequiredException } from './loaner.errors.js';

export type LoanerAgreedRate = {
  agreed_daily_rate_cents: number | null;
  daily_rate_reason: string | null;
};

/**
 * AUT-3994: the rate a booking keeps. Without an input it stays at `base` (the vehicle rate for a new
 * booking, the agreed rate for a reserved one). Making a loan free needs a reason.
 */
export function resolveLoanerAgreedRate(
  input: { dailyRateCents?: number | null; dailyRateReason?: string | null },
  base: LoanerAgreedRate,
): LoanerAgreedRate {
  const rate = input.dailyRateCents ?? base.agreed_daily_rate_cents;
  const unchanged = rate === base.agreed_daily_rate_cents;
  const reason =
    input.dailyRateReason === undefined
      ? unchanged
        ? base.daily_rate_reason
        : null
      : input.dailyRateReason?.trim() || null;
  const alreadyFreeWithoutReason = unchanged && !base.daily_rate_reason;
  if (rate === 0 && !reason && !alreadyFreeWithoutReason) {
    throw loanerRateReasonRequiredException();
  }
  return { agreed_daily_rate_cents: rate, daily_rate_reason: reason };
}

export function hasLoanerRateInput(input: {
  dailyRateCents?: number | null;
  dailyRateReason?: string | null;
}): boolean {
  return (
    input.dailyRateCents !== undefined || input.dailyRateReason !== undefined
  );
}
