import type { CostBearer, Invoice, OrderCostBearerSummary, WorkshopInvoiceSummary, WorkshopOrder } from '@/api/types'
import { customerShare } from '@/features/workshop/customer-share'
import { parseDecimalInput } from '@/lib/decimal-input'
import { lineNetBeforeGlobalDiscount, roundMoney } from '@/lib/money'
import { createCheckoutLineSummary, type DiscountState } from '../hooks/useWorkshopCalculations'
import type { CheckoutFixedTotals } from './checkout-vat'

type BearerLine = { id?: string; costBearer?: CostBearer | null; customerSharePct?: number | null }
type BearerTask = { cost_bearer?: CostBearer | null; lineItems?: BearerLine[] }

const bearerOf = (task: BearerTask, line: BearerLine): CostBearer => line.costBearer ?? task.cost_bearer ?? 'CUSTOMER'

/** True when anyone but the customer may pay: only then the order needs the split per cost bearer. */
export function hasOtherCostBearers(order: WorkshopOrder): boolean {
  const lines = (order.tasks ?? []).some((task) =>
    (task.lineItems ?? []).some((line) => bearerOf(task, line) !== 'CUSTOMER'),
  )
  return lines || (order.invoices ?? []).some((invoice) => (invoice.cost_bearer ?? 'CUSTOMER') !== 'CUSTOMER')
}

/** Who pays the lines of a task, except the customer. */
export function otherCostBearers(task: BearerTask): CostBearer[] {
  const lines = task.lineItems ?? []
  const bearers = lines.length > 0 ? lines.map((line) => bearerOf(task, line)) : [task.cost_bearer ?? 'CUSTOMER']
  return [...new Set(bearers)].filter((bearer) => bearer !== 'CUSTOMER')
}

/** Everybody who gets an invoice for the line; the customer and the dealer share a goodwill line. */
function invoicedTo(task: BearerTask, line: BearerLine): CostBearer[] {
  const bearer = bearerOf(task, line)
  if (bearer !== 'GOODWILL') return [bearer]
  const share = line.customerSharePct ?? 0
  return [...(share > 0 ? ['CUSTOMER' as const] : []), ...(share < 100 ? ['GOODWILL' as const] : [])]
}

/**
 * The issued invoice that bills a task, once every line of it is for somebody who has their invoice of this billing
 * round: the server refuses changes to such a task (AUT-4050). Null while a line can still change.
 */
export function invoiceOfBilledTask(
  order: Pick<WorkshopOrder, 'invoices' | 'billing_round'>,
  task: BearerTask,
): WorkshopInvoiceSummary | null {
  const issued = new Map(
    (order.invoices ?? [])
      .filter(
        (invoice) =>
          invoice.status !== 'DRAFT' &&
          invoice.status !== 'CANCELLED' &&
          !invoice.fully_credited_at &&
          (invoice.billing_round ?? 0) === (order.billing_round ?? 0),
      )
      .map((invoice) => [invoice.cost_bearer ?? 'CUSTOMER', invoice]),
  )
  const bearers = (task.lineItems ?? []).flatMap((line) => invoicedTo(task, line))
  if (bearers.length === 0 || !bearers.every((bearer) => issued.has(bearer))) return null
  return issued.get(bearers[0]!) ?? null
}

/** Changes whenever the amounts per cost bearer can have changed. */
export function costBearerSignature(order: WorkshopOrder, invoice: Invoice | null | undefined): string {
  return JSON.stringify([
    order.status,
    (order.tasks ?? []).map((task) => [
      task.cost_bearer,
      (task.lineItems ?? []).map((l) => [l.id, l.qty, l.unitPrice, l.costBearer, l.customerSharePct]),
    ]),
    (order.invoices ?? []).map((i) => [i.id, i.status, i.fully_credited_at]),
    invoice?.total_gross,
  ])
}

/** The split view applies when split invoicing is on and somebody else than the customer takes a part. */
export function isSplitSummary(summary: OrderCostBearerSummary): boolean {
  return (
    summary.split_invoicing &&
    (summary.internal_net !== null || summary.groups.some((group) => group.cost_bearer !== 'CUSTOMER'))
  )
}

/** Discounts typed in the billing table but not yet saved, as far as they change what the customer pays. */
export function pendingCustomerDiscount(params: {
  rows: Array<{ rowKey: string; taskId: string; lineItem: NonNullable<NonNullable<WorkshopOrder['tasks']>[number]['lineItems']>[number] }>
  tasks: Array<BearerTask & { id: string }>
  overrides: Record<string, DiscountState>
  seed: Record<string, DiscountState>
  invoice: Invoice | null | undefined
}): { net: number; tax: number } {
  const { rows, tasks, overrides, seed, invoice } = params
  let net = 0
  let tax = 0
  for (const row of rows) {
    const task = tasks.find((candidate) => candidate.id === row.taskId)
    if (!task || !overrides[row.rowKey]) continue
    const live = createCheckoutLineSummary(row, overrides, seed, invoice)
    const saved = createCheckoutLineSummary(row, {}, seed, invoice)
    // Saving puts the discount on the customer's part of the line: a percentage as is, a EUR amount unscaled.
    const part = roundMoney(saved.baseAmount * customerShare(task, row.lineItem))
    const netOf = ({ discount }: typeof saved) =>
      roundMoney(
        lineNetBeforeGlobalDiscount({
          id: row.rowKey,
          quantity: 1,
          unitPrice: part,
          taxRate: saved.lineTaxRate,
          discountType: discount.type,
          discountValue: parseDecimalInput(discount.value),
        }),
      )
    const [liveNet, savedNet] = [netOf(live), netOf(saved)]
    net += liveNet - savedNet
    tax += roundMoney((liveNet * saved.lineTaxRate) / 100) - roundMoney((savedNet * saved.lineTaxRate) / 100)
  }
  return { net: roundMoney(net), tax: roundMoney(tax) }
}

/** What the customer pays: the server's amount, plus discounts that are not saved yet. */
export function customerTotals(summary: OrderCostBearerSummary, pending: { net: number; tax: number }): CheckoutFixedTotals {
  const group = summary.groups.find((candidate) => candidate.cost_bearer === 'CUSTOMER')
  const net = group ? roundMoney(Number(group.total_net) + pending.net) : 0
  const tax = group ? roundMoney(Number(group.total_tax) + pending.tax) : 0
  // The server's gross, not net + VAT: a gross-priced line (loaner rate, AUT-3986) keeps its agreed amount.
  const gross = group ? roundMoney(Number(group.total_gross) + pending.net + pending.tax) : 0
  return { net, tax, gross, vat: null }
}

/** What the billing area shows for an order with other cost bearers. */
export type CostBearerView =
  | { status: 'loading' }
  | { status: 'error'; retry: () => void }
  | { status: 'ready'; summary: OrderCostBearerSummary; customer: CheckoutFixedTotals }
