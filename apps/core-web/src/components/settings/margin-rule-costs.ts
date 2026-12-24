import { readAmount } from '@/lib/amount-input'

/** Cost bounds of the rule form as the API takes them; null when one of them is unreadable. */
export function readCostRange(minText: string, maxText: string) {
  const cost_min = readAmount(minText)
  const cost_max = readAmount(maxText)
  if (cost_min === undefined || cost_max === undefined) return null
  return { cost_min, cost_max }
}
