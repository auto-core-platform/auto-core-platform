import { parseEuroInput } from '@/lib/euro-input'
import { formatNumber } from '@/lib/format'

/** Amount typed into a money field: null when the field is empty, undefined when the text is unreadable. */
export function readAmount(text: string): number | null | undefined {
  if (!text.trim()) return null
  return parseEuroInput(text) ?? undefined
}

/** Field text of a stored amount: 1200 -> "1.200,00", null -> "". */
export function amountToText(value: number | string | null | undefined): string {
  if (value == null) return ''
  return formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
