import { formatCurrency } from '@/lib/format'

/** Euro notes and coins in cents, largest first. */
export const DENOMINATIONS = [50000, 20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50, 20, 10, 5, 2, 1] as const

export const denominationLabel = (cents: number) => formatCurrency(cents / 100)

/** The counted amount as the API takes it; null while a field holds no whole number. */
export function denominationTotal(counts: Record<number, string>): string | null {
  let cents = 0
  for (const denomination of DENOMINATIONS) {
    const text = counts[denomination]?.trim() ?? ''
    if (!/^\d{0,5}$/.test(text)) return null
    cents += denomination * Number(text || 0)
  }
  return (cents / 100).toFixed(2)
}
