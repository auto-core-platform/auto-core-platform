import { centsToMoney, computeMoneyTotals } from '@/lib/money'
import type { InvoiceItem, WorkshopTask, WorkshopTaskLineItem } from '@/api/types'

/** Matches `DEFAULT_VAT_RATE` in `invoice-creation.helpers.ts` (server default). */
export const WORKSHOP_CHECKOUT_DEFAULT_VAT_RATE = 20

/** VAT of the checkout lines: rounded half-up once per tax rate on the summed rounded line nets (server parity). */
export function computeCheckoutInvoiceTaxTotal(
  lines: Array<{ lineNet: number; taxRatePercent: number }>,
): number {
  const totals = computeMoneyTotals(
    lines.map((line, index) => ({
      id: String(index),
      quantity: 1,
      unitPrice: line.lineNet,
      taxRate: line.taxRatePercent,
    })),
  )
  return centsToMoney(totals.taxCents)
}

export function isBillableWorkshopCheckoutLine(lineItem: WorkshopTaskLineItem): boolean {
  return lineItem.partExecutionStatus !== 'CANCELLED'
}

export function compareWorkshopTasksForBilling(a: WorkshopTask, b: WorkshopTask): number {
  const aCreated = a.createdAt ? Date.parse(a.createdAt) : 0
  const bCreated = b.createdAt ? Date.parse(b.createdAt) : 0
  if (aCreated !== bCreated) return aCreated - bCreated
  return a.id.localeCompare(b.id)
}

export interface CheckoutLineRow {
  rowKey: string
  taskId: string
  lineItem: WorkshopTaskLineItem
}

export function buildBillableCheckoutLineRows(tasks: WorkshopTask[]): CheckoutLineRow[] {
  const sortedTasks = [...tasks].sort(compareWorkshopTasksForBilling)
  return sortedTasks.flatMap((task) =>
    [...(task.lineItems ?? [])]
      .filter(isBillableWorkshopCheckoutLine)
      .map((lineItem, index) => ({
        rowKey: `${task.id}:${lineItem.id ?? `idx-${index}`}`,
        taskId: task.id,
        lineItem,
      })),
  )
}

export function findInvoiceItemByLineItemId(
  invoiceItems: InvoiceItem[],
  lineItemId: string,
): InvoiceItem | undefined {
  return invoiceItems.find((item) => item.id === lineItemId)
}

export function findInvoiceItemForWorkshopLine(
  invoiceItems: InvoiceItem[],
  workshopLineId: string,
): InvoiceItem | undefined {
  const byWorkshopLine = invoiceItems.find(
    (item) => item.workshop_task_line_item_id === workshopLineId,
  )
  if (byWorkshopLine) return byWorkshopLine
  return findInvoiceItemByLineItemId(invoiceItems, workshopLineId)
}

export function resolveCheckoutLineTaxRate(
  invoiceItem: InvoiceItem | undefined,
): number {
  if (invoiceItem) {
    const rate = Number(invoiceItem.tax_rate)
    return Number.isFinite(rate) ? rate : WORKSHOP_CHECKOUT_DEFAULT_VAT_RATE
  }
  return WORKSHOP_CHECKOUT_DEFAULT_VAT_RATE
}

export type CheckoutFooterTotalKind = 'net' | 'gross'

export interface CheckoutFooterTotalResolution {
  amount: number
  kind: CheckoutFooterTotalKind
}

export function resolveCheckoutFooterTotal(
  isCheckoutOpen: boolean,
  hasLoadedInvoice: boolean,
  checkoutGrossTotal: number,
  orderGrandTotal: number,
  invoiceGrossTotal?: number | null,
): CheckoutFooterTotalResolution {
  // An invoice that can no longer change: show the server's own total, the same number as the invoice.
  if (invoiceGrossTotal !== null && invoiceGrossTotal !== undefined && Number.isFinite(invoiceGrossTotal)) {
    return { amount: invoiceGrossTotal, kind: 'gross' }
  }
  if (isCheckoutOpen || hasLoadedInvoice) {
    return { amount: checkoutGrossTotal, kind: 'gross' }
  }
  return { amount: orderGrandTotal, kind: 'net' }
}
