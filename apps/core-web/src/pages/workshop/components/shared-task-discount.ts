import { parseDecimalInput } from '@/lib/decimal-input'
import type { CheckoutLineSummary } from '../hooks/useWorkshopCalculations'

type MaybeDeduction = { lineItem?: { unitPrice: number } }

/** A deduction (negative line) takes no discount; the server refuses any (AUT-4378). */
export function takesDiscount({ lineItem }: MaybeDeduction): boolean {
  return !lineItem || lineItem.unitPrice >= 0
}

/** The percentage all discountable lines of a task share, so the task field shows a stored discount again; else empty. */
export function sharedTaskPercent(lines: Array<Pick<CheckoutLineSummary, 'discount'> & MaybeDeduction>): string {
  const discountable = lines.filter(takesDiscount)
  const [first] = discountable
  if (!first || first.discount.type !== 'PERCENTAGE') return ''
  const shared = discountable.every(
    ({ discount }) =>
      discount.type === 'PERCENTAGE' && parseDecimalInput(discount.value) === parseDecimalInput(first.discount.value),
  )
  return shared ? first.discount.value : ''
}
