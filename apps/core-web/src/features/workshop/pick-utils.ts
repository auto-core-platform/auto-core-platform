import type {
  WorkshopOrder,
  WorkshopOrderStatus,
} from '@/api/types'
import { i18n } from '@/lib/i18n'
import { getFreePartLines } from './free-part-lines'

// SCHEDULED: planned up to the next working day (AUT-4079); the server decides the day window.
export const PICK_ELIGIBLE_WORKSHOP_ORDER_STATUSES = new Set<WorkshopOrderStatus>([
  'SCHEDULED',
  'INTAKE',
  'IN_PROGRESS',
])

export function getWorkshopCustomerDisplayName(order: WorkshopOrder) {
  if (!order.customer) return i18n.t('pick.dealerStock', { ns: 'workshop' })
  if (order.customer.type === 'COMPANY' && order.customer.company_name) {
    return order.customer.company_name
  }

  return `${order.customer.first_name ?? ''} ${order.customer.last_name ?? ''}`.trim()
}

export interface WorkshopRequiredPartLine {
  workshopTaskLineItemId: string
  taskId: string
  taskTitle: string
  itemNo: string
  /** EAN of the catalog item (order detail only), used to match scans. */
  ean?: string | null
  /** OE numbers of the catalog item without separators (order detail only), used to match scans. */
  oemCodes?: string[]
  description: string
  /** The mechanic's own request text (AUT-2309). */
  requestedText?: string | null
  /** The ordered part this one was delivered instead of (AUT-4581). */
  replacesItemNo?: string | null
  requiredQuantity: number
  /** Catalog unit ('pcs', 'l', 'm'); null when the order payload carries none. */
  unit?: string | null
}

export function getRequiredPartLines(order: WorkshopOrder | null | undefined): WorkshopRequiredPartLine[] {
  if (!order) return []

  const lines: WorkshopRequiredPartLine[] = []
  for (const task of order.tasks ?? []) {
    for (const lineItem of task.lineItems ?? []) {
      const requiredQuantity = Number(lineItem.qty)
      // Free-text PART lines (no catalog item) cannot be picked (AUT-988).
      if (lineItem.type !== 'PART' || !lineItem.catalogItemId || !Number.isFinite(requiredQuantity) || requiredQuantity <= 0) {
        continue
      }

      lines.push({
        workshopTaskLineItemId: lineItem.id,
        taskId: task.id,
        taskTitle: task.title,
        itemNo: lineItem.itemNo,
        ean: lineItem.ean ?? null,
        oemCodes: lineItem.oemCodes,
        description: lineItem.description,
        requestedText: lineItem.requestedText ?? null,
        replacesItemNo: lineItem.replacesItemNo,
        requiredQuantity,
        unit: lineItem.unit ?? null,
      })
    }
  }

  return lines
}

export function isWorkshopOrderPickEligible(order: WorkshopOrder | null | undefined): boolean {
  if (!order) return false
  if (!PICK_ELIGIBLE_WORKSHOP_ORDER_STATUSES.has(order.status)) return false
  // AUT-3875: parts of a declined estimate are not picked.
  if (order.pick_approval === 'DECLINED') return false
  // Free-text parts alone still open the drawer, which names them (AUT-4089).
  return getRequiredPartLines(order).length > 0 || getFreePartLines(order).length > 0
}

/** Lines whose pick is already done (STAGED), issued (CONSUMED) or cancelled need no further picking (AUT-2042). */
const CLOSED_PART_EXECUTION_STATUSES = new Set<string>(['STAGED', 'CONSUMED', 'CANCELLED'])

/** Pickable PART lines that still have quantity to pick; the pick queue counts only these. */
export function getOpenPickPartLines(order: WorkshopOrder | null | undefined): WorkshopRequiredPartLine[] {
  if (!order) return []

  const closedLineIds = new Set<string>()
  for (const task of order.tasks ?? []) {
    for (const lineItem of task.lineItems ?? []) {
      if (lineItem.partExecutionStatus && CLOSED_PART_EXECUTION_STATUSES.has(lineItem.partExecutionStatus)) {
        closedLineIds.add(lineItem.id)
      }
    }
  }

  return getRequiredPartLines(order).filter((line) => !closedLineIds.has(line.workshopTaskLineItemId))
}

/** Start of the job (appointment or work start); the pick queue sorts and shows by it (AUT-2049). */
export function getPickNeededFrom(order: WorkshopOrder): string | null {
  return order.scheduled_start_at ?? order.scheduledStartAt ?? null
}

/** Pick progress of one order: open pick lines out of all pickable lines (never a sum over different parts). */
export function getPickProgress(order: WorkshopOrder): { open: number; total: number } {
  const free = getFreePartLines(order).length
  return { open: getOpenPickPartLines(order).length + free, total: getRequiredPartLines(order).length + free }
}
