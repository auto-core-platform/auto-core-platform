import {
  loanerHandOverEndRequiredException,
  loanerLongPeriodConfirmRequiredException,
} from './loaner.errors.js';

/** A longer loan is unusual and needs a confirmation (AUT-4002; mirrored by the web app). */
export const LOANER_LONG_PERIOD_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export type LoanerPeriodBounds = { from: Date; to: Date };

const durationMs = ({ from, to }: LoanerPeriodBounds) =>
  to.getTime() - from.getTime();

/** Asks only when the loan gets longer: shortening a long loan is never blocked. */
export function assertLongLoanerPeriodConfirmed(
  next: LoanerPeriodBounds,
  previous: LoanerPeriodBounds | null,
  confirmed: boolean | undefined,
): void {
  if (confirmed || durationMs(next) <= LOANER_LONG_PERIOD_DAYS * DAY_MS) return;
  if (previous && durationMs(next) <= durationMs(previous)) return;
  throw loanerLongPeriodConfirmRequiredException(LOANER_LONG_PERIOD_DAYS);
}

/** A hand-over at or after the planned end needs a new one, or the loan is overdue from the start. */
export function assertLoanerHandOverEndGiven(
  handedOverAt: Date,
  plannedTo: Date,
  newPlannedTo: Date | undefined,
): void {
  if (!newPlannedTo && handedOverAt >= plannedTo) {
    throw loanerHandOverEndRequiredException(plannedTo);
  }
}
