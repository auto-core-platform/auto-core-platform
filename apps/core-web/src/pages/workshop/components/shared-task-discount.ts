import { parseDecimalInput } from '@/lib/decimal-input'
import type { CheckoutLineSummary } from '../hooks/useWorkshopCalculations'

/** The percentage all lines of a task share, so the task field shows a stored discount again; else empty. */
export function sharedTaskPercent(lines: Array<Pick<CheckoutLineSummary, 'discount'>>): string {
  const [first] = lines
  if (!first || first.discount.type !== 'PERCENTAGE') return ''
  const shared = lines.every(
    ({ discount }) =>
      discount.type === 'PERCENTAGE' && parseDecimalInput(discount.value) === parseDecimalInput(first.discount.value),
  )
  return shared ? first.discount.value : ''
}
