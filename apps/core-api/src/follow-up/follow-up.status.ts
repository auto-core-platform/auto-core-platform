import { FollowUpOutcome, FollowUpStatus } from '@prisma/client';

/** Stand of a subject that has no entry yet; it is never stored. */
export const FOLLOW_UP_STAND_OPEN = 'OPEN' as const;

/** List filter of a due list: the stand, or `ACTIVE` (everything not done, the default view). */
export const FOLLOW_UP_STAND_FILTERS = [
  'ALL',
  'ACTIVE',
  FOLLOW_UP_STAND_OPEN,
  FollowUpStatus.IN_PROGRESS,
  FollowUpStatus.DONE,
] as const;
export type FollowUpStandFilter = (typeof FOLLOW_UP_STAND_FILTERS)[number];

/** An appointment or a decline closes the case; a reached or unreached customer keeps it in progress. */
export function followUpStatusForOutcome(
  outcome: FollowUpOutcome,
): FollowUpStatus {
  return outcome === FollowUpOutcome.APPOINTMENT_BOOKED ||
    outcome === FollowUpOutcome.DECLINED
    ? FollowUpStatus.DONE
    : FollowUpStatus.IN_PROGRESS;
}

/**
 * Relation filter on a model that carries `follow_up_entries`: only the current entry decides the stand.
 * Shared by every due list that hangs a subject on the follow-up table.
 */
export function followUpStandWhere(stand: FollowUpStandFilter | undefined) {
  const current = { is_current: true };
  switch (stand) {
    case FOLLOW_UP_STAND_OPEN:
      return { follow_up_entries: { none: current } };
    case FollowUpStatus.IN_PROGRESS:
    case FollowUpStatus.DONE:
      return {
        follow_up_entries: { some: { ...current, status: stand } },
      };
    case 'ACTIVE':
      return {
        NOT: {
          follow_up_entries: {
            some: { ...current, status: FollowUpStatus.DONE },
          },
        },
      };
    default:
      return {};
  }
}
