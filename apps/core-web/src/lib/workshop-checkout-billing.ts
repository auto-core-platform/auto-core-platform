import type { components } from '@/api/generated/openapi'
import { centsToMoney, computeMoneyTotals } from '@/lib/money'
import type { InvoiceItem, WorkshopTask, WorkshopTaskLineItem } from '@/api/types'

/** VAT rate per line type as the server prices a line without an own rate (`GET workshop/orders/:id/vat-rates`). */
export type CheckoutVatRates = components['schemas']['WorkshopOrderVatRatesResponseDto']

/** The rate is not loaded (yet): VAT and gross are then unknown, never a guessed number (AUT-4343). */
const UNKNOWN_VAT_RATE = Number.NaN

/** VAT of the checkout lines: rounded half-up once per tax rate on the summed rounded line nets (server parity). */
export function computeCheckoutInvoiceTaxTotal(
  lines: Array<{ lineNet: number; taxRatePercent: number }>,
): number {
  // `computeMoneyTotals` reads a non-finite amount as 0; an unknown rate must not turn into 0 VAT.
  if (lines.some((line) => !Number.isFinite(line.taxRatePercent))) return UNKNOWN_VAT_RATE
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

/** The draft line's rate, else the order line's own rate, else the server rate of the line type. */
export function resolveCheckoutLineTaxRate(
  invoiceItem: InvoiceItem | undefined,
  lineTaxRate: number | undefined,
  lineType: WorkshopTaskLineItem['type'],
  vatRates: CheckoutVatRates | undefined,
): number {
  const rate = Number(invoiceItem ? invoiceItem.tax_rate : (lineTaxRate ?? vatRates?.[lineType]))
  return Number.isFinite(rate) ? rate : UNKNOWN_VAT_RATE
}
