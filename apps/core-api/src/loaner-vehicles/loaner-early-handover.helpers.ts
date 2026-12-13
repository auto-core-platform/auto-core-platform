import { LOANER_EARLY_HANDOVER_THRESHOLD_MS } from './loaner.constants.js';

/** True when the booking would be handed over more than the threshold before its planned start. */
export function isEarlyLoanerHandover(plannedFrom: Date, now: Date): boolean {
  return (
    plannedFrom.getTime() - now.getTime() > LOANER_EARLY_HANDOVER_THRESHOLD_MS
  );
}
