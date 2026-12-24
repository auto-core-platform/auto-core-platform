import type { WorkshopBillingPreview } from '@/api/workshop-billing-preview'
import type { Invoice, WorkshopTask } from '@/api/types'
import { roundMoney } from '@/lib/money'
import { computeCheckoutInvoiceTaxTotal } from '@/lib/workshop-checkout-billing'
import { invoiceAmounts } from './checkout-vat'

/** The shop supplies surcharge as the server computed it, for the checkout's own row and totals. */
export interface CheckoutShopSupplies {
  net: number
  taxRate: number
  /** Null when the percent of today's settings no longer explains the draft's amount. */
  percent: number | null
}

export interface CheckoutTotals {
  subtotal: number
  discountTotal: number
  net: number
  tax: number
  gross: number
}

export interface CheckoutBilling extends CheckoutTotals {
  shopSupplies: CheckoutShopSupplies | null
}

type BillingInput = {
  /** Totals of the order's lines as shown in the checkout, without the surcharge. */
  order: CheckoutTotals
  lines: Array<{ lineNet: number; lineTaxRate: number }>
  invoice: Invoice | null | undefined
  preview: WorkshopBillingPreview['shop_supplies'] | undefined
  /** Discounts typed in the checkout that the draft does not have yet. */
  hasUnsavedDiscounts: boolean
}

const itemNet = (item: Invoice['items'][number]): number =>
  roundMoney(Number(item.quantity) * Number(item.unit_price))

function previewSupplies(preview: BillingInput['preview']): CheckoutShopSupplies | null {
  if (!preview) return null
  return { net: Number(preview.net), taxRate: Number(preview.tax_rate), percent: Number(preview.percent) }
}

function invoiceSupplies(invoice: Invoice, preview: BillingInput['preview']): CheckoutShopSupplies | null {
  const item = invoice.items.find((candidate) => candidate.is_shop_supplies)
  if (!item) return null
  const net = itemNet(item)
  const percent = preview && Number(preview.net) === net ? Number(preview.percent) : null
  return { net, taxRate: Number(item.tax_rate), percent }
}

/** The invoice's own totals; null when it carries none. */
function invoiceTotals(invoice: Invoice): CheckoutTotals | null {
  const amounts = invoiceAmounts(invoice)
  if (!amounts) return null
  const lineSum = roundMoney(invoice.items.reduce((sum, item) => sum + itemNet(item), 0))
  const subtotal = invoice.items.length > 0 ? lineSum : amounts.net
  return { subtotal, discountTotal: roundMoney(subtotal - amounts.net), ...amounts }
}

function withSupplies(input: BillingInput, supplies: CheckoutShopSupplies | null): CheckoutTotals {
  if (!supplies) return input.order
  const net = roundMoney(input.order.net + supplies.net)
  const tax = computeCheckoutInvoiceTaxTotal([
    ...input.lines.map((line) => ({ lineNet: line.lineNet, taxRatePercent: line.lineTaxRate })),
    { lineNet: supplies.net, taxRatePercent: supplies.taxRate },
  ])
  // AUT-3986: gross-priced lines make gross differ from net + VAT by some cents; the surcharge keeps that.
  const rounding = input.order.gross - input.order.net - input.order.tax
  return {
    subtotal: roundMoney(input.order.subtotal + supplies.net),
    discountTotal: input.order.discountTotal,
    net,
    tax,
    // Without a VAT rate (AUT-4343) the gross is unknown too; rounding would show it as 0.
    gross: Number.isFinite(tax) ? roundMoney(net + tax + rounding) : Number.NaN,
  }
}

/**
 * AUT-4048: before a draft exists the server's preview surcharge is part of the totals; afterwards the
 * totals are the invoice's own. Only a draft with unsaved discounts is still added up from the lines.
 */
export function resolveCheckoutBilling(input: BillingInput): CheckoutBilling {
  const { invoice, preview } = input
  if (!invoice) {
    const shopSupplies = previewSupplies(preview)
    return { ...withSupplies(input, shopSupplies), shopSupplies }
  }
  const shopSupplies = invoiceSupplies(invoice, preview)
  const unsaved = input.hasUnsavedDiscounts && invoice.status === 'DRAFT'
  const fromInvoice = unsaved ? null : invoiceTotals(invoice)
  return { ...(fromInvoice ?? withSupplies(input, shopSupplies)), shopSupplies }
}

/** Changes whenever a line the surcharge depends on changes. */
export function billingLinesSignature(tasks: WorkshopTask[] | undefined, pendingEdits: number): string {
  const lines = (tasks ?? []).flatMap((task) =>
    (task.lineItems ?? []).map((line) =>
      [line.id, line.type, line.qty, line.unitPrice, line.taxRate, line.costBearer ?? task.cost_bearer, line.partExecutionStatus].join(':'),
    ),
  )
  return `${pendingEdits}|${lines.join('|')}`
}
