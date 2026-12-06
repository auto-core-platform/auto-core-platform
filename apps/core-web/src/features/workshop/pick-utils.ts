import type {
  WorkshopOrder,
  WorkshopOrderStatus,
} from '@/api/types'
import { i18n } from '@/lib/i18n'
import { normalizeApiError } from '@/api/api-error'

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
  description: string
  requiredQuantity: number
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
        description: lineItem.description,
        requiredQuantity,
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

export function getTotalRequiredQuantity(lines: WorkshopRequiredPartLine[]): number {
  return lines.reduce((sum, line) => sum + line.requiredQuantity, 0)
}

export interface PickLineError {
  lineId: string
  /** Whole units that can still be picked; null when the server did not say or nothing is left. */
  available: number | null
}

const PICK_LINE_ERROR_CODES = new Set([
  'WORKSHOP_PICK_QUANTITY_EXCEEDS_RESERVED',
  'WORKSHOP_PICK_STAGING_INCOMPLETE',
  'WORKSHOP_PICK_INSUFFICIENT_STOCK',
])

/** Maps a coded pick failure to the drawer row it concerns (by line id, else by part number). */
export function resolvePickLineError(
  error: unknown,
  lines: WorkshopRequiredPartLine[],
): PickLineError | null {
  const normalized = normalizeApiError(error)
  if (!normalized?.code || !PICK_LINE_ERROR_CODES.has(normalized.code)) return null
  const { lineId, itemNo, available } = normalized.params
  const line = lines.find(
    (candidate) =>
      candidate.workshopTaskLineItemId === lineId || (!lineId && candidate.itemNo === itemNo),
  )
  if (!line) return null
  // Stock-level shortfalls are reported per part number and location: with several lines for the same part the
  // available quantity cannot be attributed to one line, so mark the row but do not offer a quantity.
  const sharesPart = !lineId && lines.filter((candidate) => candidate.itemNo === itemNo).length > 1
  const whole = Math.floor(Number(available))
  return {
    lineId: line.workshopTaskLineItemId,
    available: !sharesPart && Number.isFinite(whole) && whole > 0 ? whole : null,
  }
}
