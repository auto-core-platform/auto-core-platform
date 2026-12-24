import type { Invoice } from '@/api/types'
import { centsToMoney, computeMoneyTotals, roundCents } from '@/lib/money'
import { formatCurrency } from '@/lib/utils'
import type { GroupedCheckoutTask } from '../hooks/useWorkshopCalculations'

/** A checkout amount that depends on the VAT rate; a dash while the rate is unknown. */
export function formatCheckoutAmount(amount: number): string {
  return Number.isFinite(amount) ? formatCurrency(amount) : '—'
}

export interface CheckoutVatBucket {
  rate: number
  tax: number
}

/** Net, VAT and gross of an invoice that can no longer change, from the server: the same numbers as the invoice. */
export interface CheckoutFixedTotals {
  net: number
  tax: number
  gross: number
  /** VAT per rate from the invoice's tax breakdown; null when it has none. */
  vat: CheckoutVatBucket[] | null
}

/**
 * VAT per rate of the billable checkout lines, rate ascending, on the one money path (`lib/money.ts`: VAT rounded half-up
 * once per rate). Null without taxed lines, or when the buckets do not add up to the total VAT shown: the caller then
 * shows the single total instead.
 */
export function checkoutVatBuckets(
  groups: GroupedCheckoutTask[],
  totalTax: number,
  shopSupplies?: { net: number; taxRate: number } | null,
): CheckoutVatBucket[] | null {
  const lines = [
    ...groups.flatMap((group) => group.lines),
    ...(shopSupplies ? [{ lineNet: shopSupplies.net, lineTaxRate: shopSupplies.taxRate }] : []),
  ]
  const totals = computeMoneyTotals(
    lines.map((line, index) => ({ id: String(index), quantity: 1, unitPrice: line.lineNet, taxRate: line.lineTaxRate })),
  )
  const buckets = totals.buckets
    .filter((bucket) => bucket.rate > 0)
    .map((bucket) => ({ rate: bucket.rate, tax: centsToMoney(bucket.taxCents) }))
  if (buckets.length === 0) return null
  const sumCents = totals.buckets.reduce((sum, bucket) => sum + (bucket.rate > 0 ? bucket.taxCents : 0), 0)
  return Math.abs(centsToMoney(sumCents) - totalTax) < 0.005 ? buckets : null
}

/** What gross differs from net + VAT by (gross-priced lines); null when they add up. */
export function checkoutRounding(net: number, tax: number, gross: number): number | null {
  const cents = roundCents(gross - net - tax)
  // Without a VAT rate (AUT-4343) there is no gross to differ from.
  return !Number.isFinite(gross - net - tax) || cents === 0 ? null : centsToMoney(cents)
}

/** The invoice's own net, VAT and gross as the server computed them; null when it carries none. */
export function invoiceAmounts(invoice: Invoice): { net: number; tax: number; gross: number } | null {
  const net = Number(invoice.total_net)
  const tax = Number(invoice.total_tax)
  const gross = Number(invoice.total_gross)
  return [net, tax, gross].every(Number.isFinite) ? { net, tax, gross } : null
}

/**
 * Totals of an issued invoice (any status but DRAFT) as the server computed them, so the footer shows the invoice's own
 * gross (AUT-2632). A draft can still change in checkout (unsaved discounts) and keeps the live checkout totals: null.
 */
export function fixedInvoiceTotals(invoice: Invoice | null | undefined): CheckoutFixedTotals | null {
  if (!invoice || invoice.status === 'DRAFT') return null
  const amounts = invoiceAmounts(invoice)
  if (!amounts) return null
  const vat = (invoice.tax_breakdown ?? [])
    .map((bucket) => ({ rate: Number(bucket.rate), tax: Number(bucket.tax) }))
    .filter((bucket) => bucket.rate > 0 && Number.isFinite(bucket.tax))
    .sort((a, b) => a.rate - b.rate)
  return { ...amounts, vat: vat.length > 0 ? vat : null }
}
