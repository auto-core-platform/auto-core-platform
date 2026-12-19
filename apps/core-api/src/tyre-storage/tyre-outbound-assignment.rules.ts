import type { WorkshopOrderStatus } from '@prisma/client';

/** Orders that can still hand a set out: booked and not started (same window as the prepare list). */
export const OUTBOUND_PICKABLE_ORDER_STATUSES = [
  'SCHEDULED',
  'INTAKE',
] as const satisfies readonly WorkshopOrderStatus[];

/** Orders whose open assignment still competes for a set; cancelled, completed and invoiced ones do not. */
export const OUTBOUND_LIVE_ORDER_STATUSES = [
  'SCHEDULED',
  'INTAKE',
  'IN_PROGRESS',
] as const satisfies readonly WorkshopOrderStatus[];

export type OutboundAssignmentState =
  'NONE' | 'ASSIGNED' | 'CONFLICT' | 'SET_UNAVAILABLE' | 'FULFILLED';

type ClassifyInput = {
  setStatus: string;
  /** Other live orders holding an open assignment for the same set. */
  competingOrders: number;
  /** The set's latest CHECK_OUT was booked for this very order (AUT-2661). */
  checkedOutForThisOrder: boolean;
};

/**
 * Unambiguous = the set is stored and no other live order holds it. A set that left storage on a check-out for
 * this very order is FULFILLED (neutral); any other disappearance stays SET_UNAVAILABLE.
 */
export function classifyOutboundAssignment(
  input: ClassifyInput,
): Exclude<OutboundAssignmentState, 'NONE'> {
  if (input.setStatus !== 'IN_STORAGE') {
    return input.checkedOutForThisOrder ? 'FULFILLED' : 'SET_UNAVAILABLE';
  }
  return input.competingOrders > 0 ? 'CONFLICT' : 'ASSIGNED';
}

/** Only an unambiguous assignment on a booked, not yet started order with an appointment is pickable. */
export function isOutboundPickable(input: {
  state: OutboundAssignmentState;
  orderStatus: string;
  scheduledStartAt: Date | null;
}): boolean {
  return (
    input.state === 'ASSIGNED' &&
    input.scheduledStartAt !== null &&
    (OUTBOUND_PICKABLE_ORDER_STATUSES as readonly string[]).includes(
      input.orderStatus,
    )
  );
}
