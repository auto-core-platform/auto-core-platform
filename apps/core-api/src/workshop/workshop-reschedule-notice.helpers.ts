import { WorkshopOrderPurpose, WorkshopOrderStatus } from '@prisma/client';

/** Audit rows of the advisor decision "phone" or "not needed" after an appointment moved (AUT-2078). */
export const RESCHEDULE_NOTICE_AUDIT_ENTITY = 'WorkshopOrder';
export const RESCHEDULE_NOTICE_AUDIT_SOURCE =
  'workshop-order-reschedule-notice';
/** Audit row of the queued email, so the actor shows next to the outbox row. */
export const RESCHEDULE_NOTICE_EMAIL_AUDIT_SOURCE =
  'workshop-order-reschedule-notice-email';

export const RESCHEDULE_NOTICE_DECISIONS = [
  'EMAIL',
  'PHONE',
  'NOT_NEEDED',
] as const;
export type RescheduleNoticeDecision =
  (typeof RESCHEDULE_NOTICE_DECISIONS)[number];

export interface RescheduleNoticeSubject {
  purpose: WorkshopOrderPurpose;
  customer_id: string | null;
  status: WorkshopOrderStatus;
  scheduled_start_at: Date | null;
  reschedule_notice_from_start_at: Date | null;
}

/**
 * The `reschedule_notice_from_start_at` value a move writes: the start the customer was told about while the move
 * leaves them uninformed, null when the order is back on that start, undefined when nothing changes (a bay change,
 * a longer slot, an order without a customer appointment).
 */
export function resolveRescheduleNoticeMarker(
  existing: RescheduleNoticeSubject,
  newStart: Date,
): Date | null | undefined {
  if (
    existing.purpose !== WorkshopOrderPurpose.CUSTOMER_REPAIR ||
    existing.customer_id === null ||
    existing.status !== WorkshopOrderStatus.SCHEDULED ||
    existing.scheduled_start_at === null ||
    existing.scheduled_start_at.getTime() === newStart.getTime()
  ) {
    return undefined;
  }
  const told =
    existing.reschedule_notice_from_start_at ?? existing.scheduled_start_at;
  return told.getTime() === newStart.getTime() ? null : told;
}
