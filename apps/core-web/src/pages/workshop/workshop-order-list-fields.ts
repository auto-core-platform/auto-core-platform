import type { WorkshopOrder } from '@/api/types'
import { lineGrossAmount, roundMoney } from '@/lib/money'

const OPEN_STATUSES: ReadonlySet<WorkshopOrder['status']> = new Set(['SCHEDULED', 'INTAKE', 'IN_PROGRESS'])

/** Net sum of all task line items, taken from the list payload (no extra request). Null when there are none. */
export function workshopOrderNetTotal(order: Pick<WorkshopOrder, 'tasks'>): number | null {
  const items = (order.tasks ?? []).flatMap((task) => task.lineItems ?? [])
  if (items.length === 0) return null
  return roundMoney(
    items.reduce(
      (sum, item) =>
        sum + roundMoney(lineGrossAmount({ quantity: Number(item.qty), unitPrice: Number(item.unitPrice) })),
      0,
    ),
  )
}

/** Committed appointment: the scheduled start of the order. */
export function workshopOrderScheduledStart(order: WorkshopOrder): string | null {
  return order.scheduledStartAt ?? order.scheduled_start_at ?? null
}

export function workshopOrderScheduledEnd(order: WorkshopOrder): string | null {
  return order.scheduledEndAt ?? order.scheduled_end_at ?? null
}

/**
 * Overdue: an open order whose appointment has passed. Orders not yet started (SCHEDULED, INTAKE) are overdue after
 * the start, running orders after the end.
 */
export function isWorkshopOrderOverdue(
  row: { status: WorkshopOrder['status']; scheduledStartAt?: string | null; scheduledEndAt?: string | null },
  now: number = Date.now(),
): boolean {
  if (!OPEN_STATUSES.has(row.status)) return false
  const reference = row.status === 'IN_PROGRESS' ? (row.scheduledEndAt ?? row.scheduledStartAt) : row.scheduledStartAt
  if (!reference) return false
  const time = Date.parse(reference)
  return Number.isFinite(time) && time < now
}

/** The promised pickup has passed and the order is not finished (AUT-4022). */
export function isWorkshopPickupOverdue(
  row: { status: WorkshopOrder['status']; pickupPromisedAt?: string | null },
  now: number = Date.now(),
): boolean {
  return OPEN_STATUSES.has(row.status) && Boolean(row.pickupPromisedAt) && Date.parse(row.pickupPromisedAt as string) < now
}

export type WorkshopOrderDuration = { unit: 'minutes' | 'hours' | 'days'; count: number }

/** Whole minutes under an hour, whole hours under a day, then whole days (AUT-4022). */
export function workshopOrderDuration(since: string, now: number = Date.now()): WorkshopOrderDuration {
  const minutes = Math.max(0, Math.floor((now - Date.parse(since)) / 60_000))
  if (minutes < 60) return { unit: 'minutes', count: minutes }
  if (minutes < 24 * 60) return { unit: 'hours', count: Math.floor(minutes / 60) }
  return { unit: 'days', count: Math.floor(minutes / (24 * 60)) }
}
