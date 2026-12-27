import type { LegalEntityRecord } from '@/api/site-admin'
import { parseLocalizedAmount } from '@/lib/euro-input'
import { formatQuantityLocalized } from '@/lib/format/display'

/** Statutory gross limits of an invoice without customer data (mirrors the API). */
export const STATUTORY_SMALL_AMOUNT_LIMITS = { AT: 400, DE: 250 } as const

export function smallAmountLimitText(value: LegalEntityRecord['small_amount_invoice_limit'], language: string): string {
  return value ? formatQuantityLocalized(value, language, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : ''
}

/** Null when empty (statutory), undefined when unreadable, not positive or above the statutory limit. */
export function parseSmallAmountLimit(
  text: string,
  country: LegalEntityRecord['country_iso'],
  language: string,
): number | null | undefined {
  if (!text.trim()) return null
  const limit = parseLocalizedAmount(text, language)
  if (limit === null || limit <= 0 || limit > STATUTORY_SMALL_AMOUNT_LIMITS[country]) return undefined
  return limit
}
