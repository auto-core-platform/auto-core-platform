import type {
  WorkshopOrder,
  WorkshopOrderStatus,
} from '@/api/types'
import { i18n } from '@/lib/i18n'

export const PICK_ELIGIBLE_WORKSHOP_ORDER_STATUSES = new Set<WorkshopOrderStatus>([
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
  description: string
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
        description: lineItem.description,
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
  return getRequiredPartLines(order).length > 0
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

/** Pick queue membership: eligible order status and at least one open pick line. */
export function hasOpenPickQuantity(order: WorkshopOrder | null | undefined): boolean {
  if (!order) return false
  if (!PICK_ELIGIBLE_WORKSHOP_ORDER_STATUSES.has(order.status)) return false
  return getOpenPickPartLines(order).length > 0
}

/** Start of the job (appointment or work start); the pick queue sorts and shows by it (AUT-2049). */
export function getPickNeededFrom(order: WorkshopOrder): string | null {
  return order.scheduled_start_at ?? order.scheduledStartAt ?? null
}

/** Pick progress of one order: open pick lines out of all pickable lines (never a sum over different parts). */
export function getPickProgress(order: WorkshopOrder): { open: number; total: number } {
  return { open: getOpenPickPartLines(order).length, total: getRequiredPartLines(order).length }
}

/** Urgency order: running jobs first, then earliest start; jobs without a start last, then oldest first. */
export function comparePickUrgency(left: WorkshopOrder, right: WorkshopOrder): number {
  const leftRunning = left.status === 'IN_PROGRESS' ? 0 : 1
  const rightRunning = right.status === 'IN_PROGRESS' ? 0 : 1
  if (leftRunning !== rightRunning) return leftRunning - rightRunning

  const leftStart = getPickNeededFrom(left)
  const rightStart = getPickNeededFrom(right)
  if (leftStart && rightStart && leftStart !== rightStart) return Number(new Date(leftStart)) - Number(new Date(rightStart))
  if (leftStart && !rightStart) return -1
  if (!leftStart && rightStart) return 1

  return Number(new Date(left.createdAt)) - Number(new Date(right.createdAt))
}
