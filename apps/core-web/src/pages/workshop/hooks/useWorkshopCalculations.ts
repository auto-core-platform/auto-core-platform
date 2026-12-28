import { taskLineNet } from '@/components/workshop/task-line-item-edits'
import { useMemo } from 'react'
import { parseDecimalInput } from '@/lib/decimal-input'
import {
  centsToMoney,
  computeMoneyTotals,
  lineGrossAmount,
  lineNetBeforeGlobalDiscount,
  roundMoney,
} from '@/lib/money'
import type {
  DiscountType,
  WorkshopTask,
  WorkshopTaskLineItem,
} from '@/api/types'
import type { Invoice } from '@/api/types'
import { laborStandardHours as lineStandardHours } from '@/components/workshop/labor-resolution'
import {
  buildBillableCheckoutLineRows,
  computeCheckoutInvoiceTaxTotal,
  findInvoiceItemForWorkshopLine,
  resolveCheckoutLineTaxRate,
  type CheckoutVatRates,
} from '@/lib/workshop-checkout-billing'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface DiscountState {
  type: DiscountType | null
  value: string
}

export interface CheckoutLineSummary {
  rowKey: string
  taskId: string
  lineItem: WorkshopTaskLineItem
  discount: DiscountState
  baseAmount: number
  discountAmount: number
  lineNet: number
  lineTaxRate: number
  taxAmount: number
}

export interface GroupedCheckoutTask {
  task: WorkshopTask
  lines: CheckoutLineSummary[]
  subtotal: number
  discountTotal: number
  netTotal: number
}

export interface TaskTotals {
  parts: number
  fees: number
  labor: number
  total: number
  laborStandardHours: number
  laborActualHours: number
  laborInternalCost: number
  hasLaborCostData: boolean
}

interface UseWorkshopCalculationsInput {
  /** The raw tasks from the workshop order (may be undefined). */
  orderTasks: WorkshopTask[] | undefined
  /** Per-task line item overrides from optimistic updates. */
  taskLineItemOverrides: Record<string, WorkshopTask['lineItems']>
  /** Per-line discount overrides set by the user in the checkout view. */
  lineDiscountOverrides: Record<string, DiscountState>
  /** The fetched invoice (if any) used for discount seeding and tax rates. */
  fetchedInvoice: Invoice | null | undefined
  /** Server VAT rates per line type for lines that are on no draft yet. */
  vatRates?: CheckoutVatRates
  /** AUT-4049: lines an earlier invoice already billed; the checkout leaves them out. */
  billedLineItemIds?: string[]
  /** Whether the checkout view is currently active (affects which totals to surface). */
  isCheckoutView: boolean
}

// ---------------------------------------------------------------------------
// Pure helpers (exported for direct unit testing)
// ---------------------------------------------------------------------------

export const EMPTY_DISCOUNT_STATE: DiscountState = { type: null, value: '' }

export function buildTaskLineRowKey(
  taskId: string,
  lineItemId: string | undefined,
  index: number,
): string {
  return `${taskId}:${lineItemId ?? `idx-${index}`}`
}

export function calculateTaskRawTotals(task: WorkshopTask): TaskTotals {
  const lineItems = task.lineItems ?? []
  const partsLines = lineItems.filter((li) => li.type === 'PART')
  const feeLines = lineItems.filter((li) => li.type === 'FEE')
  const laborLines = lineItems.filter((li) => li.type === 'LABOR')

  const sumRounded = (lines: WorkshopTaskLineItem[]) =>
    roundMoney(
      lines.reduce(
        (sum, li) => sum + roundMoney(taskLineNet(li)),
        0,
      ),
    )
  const parts = sumRounded(partsLines)
  const fees = sumRounded(feeLines)
  const labor = sumRounded(laborLines)

  const laborStandardHours = laborLines.reduce(
    (sum, li) => sum + (lineStandardHours(li) ?? 0),
    0,
  )
  // AUT-2468: hours entered by hand win; without any, the clocked time of the task is shown.
  const hasManualActualHours = laborLines.some((li) => li.actualHours != null)
  const laborActualHours = hasManualActualHours
    ? laborLines.reduce((sum, li) => sum + (li.actualHours ?? 0), 0)
    : (task.trackedHours ?? 0)
  const laborInternalCost = laborLines.reduce((sum, li) => {
    if (li.internalCostRate == null) return sum
    // A fixed-price line's quantity is not its time (AUT-4352).
    const costHours = li.actualHours ?? (li.isFixedPrice ? (lineStandardHours(li) ?? 0) : li.qty)
    return sum + costHours * li.internalCostRate
  }, 0)
  const hasLaborCostData = laborLines.some(
    (li) => li.internalCostRate != null,
  )

  return {
    parts,
    fees,
    labor,
    total: roundMoney(parts + fees + labor),
    laborStandardHours,
    laborActualHours,
    laborInternalCost,
    hasLaborCostData,
  }
}

export function withoutBilledLines<T extends { lineItem: { id?: string } }>(rows: T[], billedLineItemIds?: string[]): T[] {
  if (!billedLineItemIds?.length) return rows
  const billed = new Set(billedLineItemIds)
  return rows.filter((row) => !row.lineItem.id || !billed.has(row.lineItem.id))
}

export function buildDiscountSeedFromInvoice(
  checkoutLineRows: Array<{ rowKey: string; lineItem: WorkshopTaskLineItem }>,
  fetchedInvoice: Invoice,
): Record<string, DiscountState> {
  const seed: Record<string, DiscountState> = {}
  checkoutLineRows.forEach((lineRow) => {
    const invoiceItem = findInvoiceItemForWorkshopLine(
      fetchedInvoice.items,
      lineRow.lineItem.id,
    )
    if (!invoiceItem) return
    seed[lineRow.rowKey] = {
      type: invoiceItem.line_discount_type ?? null,
      value:
        invoiceItem.line_discount_value !== null &&
        invoiceItem.line_discount_value !== undefined
          ? String(invoiceItem.line_discount_value)
          : '',
    }
  })
  return seed
}

/** The discount the task line already carries, e.g. from the customer's price group. */
function taskLineDiscount({ lineDiscountPercent, lineDiscountAmount }: WorkshopTaskLineItem): DiscountState {
  if (lineDiscountAmount) return { type: 'FLAT_AMOUNT', value: String(lineDiscountAmount) }
  return lineDiscountPercent ? { type: 'PERCENTAGE', value: String(lineDiscountPercent) } : EMPTY_DISCOUNT_STATE
}

export function createCheckoutLineSummary(
  row: { rowKey: string; taskId: string; lineItem: WorkshopTaskLineItem },
  lineDiscountOverrides: Record<string, DiscountState>,
  discountSeedFromInvoice: Record<string, DiscountState>,
  fetchedInvoice?: Invoice | null,
  vatRates?: CheckoutVatRates,
): CheckoutLineSummary {
  const { rowKey, taskId, lineItem } = row
  const discount =
    lineDiscountOverrides[rowKey] ?? discountSeedFromInvoice[rowKey] ?? taskLineDiscount(lineItem)
  const invoiceItem = fetchedInvoice
    ? findInvoiceItemForWorkshopLine(fetchedInvoice.items, lineItem.id)
    : undefined
  const lineTaxRate = resolveCheckoutLineTaxRate(invoiceItem, lineItem.taxRate, lineItem.type, vatRates)
  const baseAmount = roundMoney(lineGrossAmount({ quantity: lineItem.qty, unitPrice: lineItem.unitPrice }))
  const lineNet = roundMoney(
    lineNetBeforeGlobalDiscount({
      id: rowKey,
      quantity: lineItem.qty,
      unitPrice: lineItem.unitPrice,
      taxRate: lineTaxRate,
      discountType: discount.type,
      discountValue: parseDecimalInput(discount.value),
    }),
  )
  const discountAmount = roundMoney(baseAmount - lineNet)
  const taxAmount = roundMoney((lineNet * lineTaxRate) / 100)
  return {
    rowKey,
    taskId,
    lineItem,
    discount,
    baseAmount,
    discountAmount,
    lineNet,
    lineTaxRate,
    taxAmount,
  }
}

export function groupCheckoutTasksByTask(
  tasks: WorkshopTask[],
  checkoutLineSummaryByRowKey: Map<string, CheckoutLineSummary>,
): GroupedCheckoutTask[] {
  return tasks.map((task) => {
    const lines = (task.lineItems ?? [])
      .map((lineItem, index) => {
        const rowKey = buildTaskLineRowKey(task.id, lineItem.id, index)
        return checkoutLineSummaryByRowKey.get(rowKey) ?? null
      })
      .filter((line): line is CheckoutLineSummary => line !== null)

    const subtotal = lines.reduce((sum, l) => sum + l.baseAmount, 0)
    const discountTotal = lines.reduce((sum, l) => sum + l.discountAmount, 0)
    const netTotal = lines.reduce((sum, l) => sum + l.lineNet, 0)

    return { task, lines, subtotal, discountTotal, netTotal }
  })
}

/** Gross of the checkout as the invoice states it, including the rounding of gross-priced lines. */
function checkoutGross(summaries: CheckoutLineSummary[]): number {
  const totals = computeMoneyTotals(
    summaries.map(({ rowKey, lineItem, lineTaxRate, discount }) => ({
      id: rowKey,
      quantity: lineItem.qty,
      unitPrice: lineItem.unitPrice,
      grossUnitPrice: lineItem.grossUnitPrice,
      taxRate: lineTaxRate,
      discountType: discount.type,
      discountValue: parseDecimalInput(discount.value),
    })),
  )
  return centsToMoney(totals.grossCents)
}

export function aggregateCheckoutSummaries(checkoutLineSummaries: CheckoutLineSummary[]) {
  const checkoutPartsTotal = checkoutLineSummaries
    .filter((l) => l.lineItem.type === 'PART')
    .reduce((sum, l) => sum + l.lineNet, 0)

  const checkoutFeesTotal = checkoutLineSummaries
    .filter((l) => l.lineItem.type === 'FEE')
    .reduce((sum, l) => sum + l.lineNet, 0)

  const checkoutLaborTotal = checkoutLineSummaries
    .filter((l) => l.lineItem.type === 'LABOR')
    .reduce((sum, l) => sum + l.lineNet, 0)

  const checkoutSubtotal = roundMoney(checkoutLineSummaries.reduce((sum, l) => sum + l.baseAmount, 0))
  const checkoutDiscountTotal = roundMoney(checkoutLineSummaries.reduce((sum, l) => sum + l.discountAmount, 0))
  const checkoutNetTotal = roundMoney(checkoutLineSummaries.reduce((sum, l) => sum + l.lineNet, 0))
  const checkoutTaxTotal = computeCheckoutInvoiceTaxTotal(
    checkoutLineSummaries.map((line) => ({
      lineNet: line.lineNet,
      taxRatePercent: line.lineTaxRate,
    })),
  )
  // Unknown rate: the gross is unknown too (rounding NaN would show it as 0).
  const checkoutGrossTotal = Number.isFinite(checkoutTaxTotal) ? checkoutGross(checkoutLineSummaries) : NaN

  return {
    checkoutPartsTotal,
    checkoutFeesTotal,
    checkoutLaborTotal,
    checkoutSubtotal,
    checkoutDiscountTotal,
    checkoutNetTotal,
    checkoutTaxTotal,
    checkoutGrossTotal,
  }
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export function useWorkshopCalculations({
  orderTasks,
  taskLineItemOverrides,
  lineDiscountOverrides,
  fetchedInvoice,
  vatRates,
  billedLineItemIds,
  isCheckoutView,
}: UseWorkshopCalculationsInput) {
  // ── Normalize tasks with overrides ────────────────────────────────────
  const tasks = useMemo<WorkshopTask[]>(
    () =>
      (orderTasks ?? []).map((task) => ({
        ...task,
        lineItems: taskLineItemOverrides[task.id] ?? task.lineItems ?? [],
        mechanicNotes: task.mechanicNotes ?? '',
      })),
    [orderTasks, taskLineItemOverrides],
  )

  // ── Per-task raw totals (no discounts) ────────────────────────────────
  const rawTaskTotals = useMemo(
    () =>
      new Map<string, TaskTotals>(
        tasks.map((task) => [task.id, calculateTaskRawTotals(task)]),
      ),
    [tasks],
  )

  const baseOrderTotals = useMemo(() => {
    const values = Array.from(rawTaskTotals.values())
    return {
      parts: roundMoney(values.reduce((sum, taskTotals) => sum + taskTotals.parts, 0)),
      fees: roundMoney(values.reduce((sum, taskTotals) => sum + taskTotals.fees, 0)),
      labor: roundMoney(values.reduce((sum, taskTotals) => sum + taskTotals.labor, 0)),
      laborInternalCost: values.reduce(
        (sum, taskTotals) => sum + taskTotals.laborInternalCost,
        0,
      ),
      hasLaborCostData: values.some((taskTotals) => taskTotals.hasLaborCostData),
    }
  }, [rawTaskTotals])

  // ── Flat list of checkout line rows ───────────────────────────────────
  const checkoutLineRows = useMemo(
    () => withoutBilledLines(buildBillableCheckoutLineRows(tasks), billedLineItemIds),
    [tasks, billedLineItemIds],
  )

  // ── Discount seed from existing invoice ───────────────────────────────
  const discountSeedFromInvoice = useMemo(
    () =>
      fetchedInvoice
        ? buildDiscountSeedFromInvoice(checkoutLineRows, fetchedInvoice)
        : {},
    [checkoutLineRows, fetchedInvoice],
  )

  // ── Per-line summaries (base, discount, net, tax) ─────────────────────
  const checkoutLineSummaries = useMemo<CheckoutLineSummary[]>(
    () =>
      checkoutLineRows.map((row) =>
        createCheckoutLineSummary(
          row,
          lineDiscountOverrides,
          discountSeedFromInvoice,
          fetchedInvoice,
          vatRates,
        ),
      ),
    [checkoutLineRows, discountSeedFromInvoice, fetchedInvoice, lineDiscountOverrides, vatRates],
  )

  // ── Lookup maps ───────────────────────────────────────────────────────
  const checkoutLineSummaryByRowKey = useMemo(
    () => new Map(checkoutLineSummaries.map((s) => [s.rowKey, s])),
    [checkoutLineSummaries],
  )
  const checkoutLineRowByRowKey = useMemo(
    () => new Map(checkoutLineRows.map((r) => [r.rowKey, r])),
    [checkoutLineRows],
  )

  // ── Grouped checkout tasks ────────────────────────────────────────────
  const groupedCheckoutTasks = useMemo<GroupedCheckoutTask[]>(
    () => groupCheckoutTasksByTask(tasks, checkoutLineSummaryByRowKey),
    [checkoutLineSummaryByRowKey, tasks],
  )

  // ── Checkout aggregate totals ─────────────────────────────────────────
  const {
    checkoutPartsTotal,
    checkoutFeesTotal,
    checkoutLaborTotal,
    checkoutSubtotal,
    checkoutDiscountTotal,
    checkoutNetTotal,
    checkoutTaxTotal,
    checkoutGrossTotal,
  } = useMemo(
    () => aggregateCheckoutSummaries(checkoutLineSummaries),
    [checkoutLineSummaries],
  )

  // ── View-aware order totals ───────────────────────────────────────────
  const orderPartsTotal = isCheckoutView ? checkoutPartsTotal : baseOrderTotals.parts
  const orderFeesTotal = isCheckoutView ? checkoutFeesTotal : baseOrderTotals.fees
  const orderLaborTotal = isCheckoutView ? checkoutLaborTotal : baseOrderTotals.labor
  const orderGrandTotal = roundMoney(orderPartsTotal + orderFeesTotal + orderLaborTotal)
  const orderLaborRevenue = orderLaborTotal
  const orderLaborInternalCostTotal = baseOrderTotals.laborInternalCost
  const orderLaborMarginPercent =
    baseOrderTotals.hasLaborCostData && orderLaborRevenue > 0
      ? ((orderLaborRevenue - orderLaborInternalCostTotal) / orderLaborRevenue) * 100
      : null

  return {
    // Normalized tasks
    tasks,
    // Per-task raw totals
    rawTaskTotals,
    // Base order totals
    baseOrderPartsTotal: baseOrderTotals.parts,
    baseOrderFeesTotal: baseOrderTotals.fees,
    baseOrderLaborTotal: baseOrderTotals.labor,
    // Checkout structures
    checkoutLineRows,
    checkoutLineSummaries,
    checkoutLineSummaryByRowKey,
    checkoutLineRowByRowKey,
    groupedCheckoutTasks,
    // Discount seed (needed by parent handlers for inline discount edits)
    discountSeedFromInvoice,
    // Checkout totals
    checkoutPartsTotal,
    checkoutFeesTotal,
    checkoutLaborTotal,
    checkoutSubtotal,
    checkoutDiscountTotal,
    checkoutNetTotal,
    checkoutTaxTotal,
    checkoutGrossTotal,
    // View-aware totals
    orderPartsTotal,
    orderFeesTotal,
    orderLaborTotal,
    orderGrandTotal,
    orderLaborRevenue,
    orderLaborInternalCostTotal,
    orderLaborMarginPercent,
    hasOrderLaborCostData: baseOrderTotals.hasLaborCostData,
  }
}
