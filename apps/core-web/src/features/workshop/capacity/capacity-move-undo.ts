import type { WorkshopOrder } from '@/api/types'
import { getCustomerDisplayName } from '@/pages/customers/customer-detail-model'

/** Where an order sits: its bay and planned window. */
export type CapacitySlot = { bayId: string; startIso: string; endIso: string }

/**
 * The PATCH that takes a capacity move back: bay, window and bring time as they were. It names the moved slot, so
 * a change someone made meanwhile is not overwritten (AUT-4121).
 */
export function undoMovePayload(order: WorkshopOrder, previous: CapacitySlot, moved: CapacitySlot, nowMs: number) {
  return {
    id: order.id,
    bayId: previous.bayId,
    scheduledStartAt: previous.startIso,
    scheduledEndAt: previous.endIso,
    expectedBayId: moved.bayId,
    expectedScheduledStartAt: moved.startIso,
    expectedScheduledEndAt: moved.endIso,
    restoreBringAt: order.bring_at ? new Date(order.bring_at).toISOString() : null,
    restoreBringManual: Boolean(order.bring_at && order.bring_at_manual),
    customerWaits: order.customer_waits ?? false,
    keyDrop: order.key_drop ?? false,
    // An overdue or carried-over order goes back to a start that has passed.
    ...(Date.parse(previous.startIso) < nowMs && { allowPastStart: true }),
  }
}

/** The order as the planner's "does this move the customer's appointment" rules read it. */
export function noticeSubject(order: WorkshopOrder, previous: CapacitySlot) {
  return {
    status: order.status as 'SCHEDULED',
    occupancyKind: 'BOOKING' as const,
    scheduledStartAt: previous.startIso,
    bringAt: order.bring_at ? new Date(order.bring_at).toISOString() : undefined,
    customer: order.customer,
  }
}

export function noticeTarget(order: WorkshopOrder) {
  return {
    orderId: order.id,
    orderNumber: order.order_number ?? order.id,
    customerName: order.customer ? (getCustomerDisplayName(order.customer) ?? null) : null,
  }
}
