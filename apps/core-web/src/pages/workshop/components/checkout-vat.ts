import { computeUnroundedLineTax, roundMoneyHalfUp } from '@/lib/workshop-checkout-billing'
import type { GroupedCheckoutTask } from '../hooks/useWorkshopCalculations'

export interface CheckoutVatBucket {
  rate: number
  tax: number
}

/**
 * VAT per rate of the billable checkout lines, rate ascending. Null when the per-rate amounts (each rounded) do not add
 * up to the invoice's total VAT (which rounds once over all lines): the caller then shows the single total instead.
 */
export function checkoutVatBuckets(groups: GroupedCheckoutTask[], totalTax: number): CheckoutVatBucket[] | null {
  const unrounded = new Map<number, number>()
  for (const group of groups) {
    for (const line of group.lines) {
      unrounded.set(line.lineTaxRate, (unrounded.get(line.lineTaxRate) ?? 0) + computeUnroundedLineTax(line.lineNet, line.lineTaxRate))
    }
  }
  const buckets = [...unrounded.entries()]
    .filter(([rate]) => rate > 0)
    .sort(([a], [b]) => a - b)
    .map(([rate, tax]) => ({ rate, tax: roundMoneyHalfUp(tax) }))
  if (buckets.length === 0) return null
  const sum = roundMoneyHalfUp(buckets.reduce((acc, bucket) => acc + bucket.tax, 0))
  return Math.abs(sum - totalTax) < 0.005 ? buckets : null
}
