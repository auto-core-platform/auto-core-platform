import { FollowUpOutcome, FollowUpStatus } from '@prisma/client';

/** Stand of a subject that has no entry yet; it is never stored. */
export const FOLLOW_UP_STAND_OPEN = 'OPEN' as const;

/** Cases whose resubmission day is today or earlier, whatever their result (AUT-3672). */
export const FOLLOW_UP_DUE_FILTER = 'FOLLOW_UP_DUE' as const;

/**
 * List filter of a due list: the stand, `ACTIVE` (everything not done plus due resubmissions, the default view) or
 * {@link FOLLOW_UP_DUE_FILTER}.
 */
export const FOLLOW_UP_STAND_FILTERS = [
  'ALL',
  'ACTIVE',
  FOLLOW_UP_STAND_OPEN,
  FollowUpStatus.IN_PROGRESS,
  FollowUpStatus.DONE,
  FOLLOW_UP_DUE_FILTER,
] as const;
export type FollowUpStandFilter = (typeof FOLLOW_UP_STAND_FILTERS)[number];

/**
 * An appointment or a decline closes the case; a reached or unreached customer keeps it in progress. The
 * Gewährleistung list overrides this with the real appointment (see `gewaehrleistung-due-stand.ts`).
 */
export function followUpStatusForOutcome(
  outcome: FollowUpOutcome,
): FollowUpStatus {
  return outcome === FollowUpOutcome.APPOINTMENT_BOOKED ||
    outcome === FollowUpOutcome.DECLINED
    ? FollowUpStatus.DONE
    : FollowUpStatus.IN_PROGRESS;
}
