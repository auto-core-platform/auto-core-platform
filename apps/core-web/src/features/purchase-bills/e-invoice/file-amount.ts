import { formatCurrency, formatNumber } from '@/lib/format'

/** Amount as the file says; the currency is unchecked text of the file and may be no valid code. */
export function formatFileAmount(amount: string | null, currency: string | null): string {
  if (amount === null) return '–'
  if (currency === null || currency === 'EUR') return formatCurrency(amount)
  return `${formatNumber(Number(amount), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`
}
