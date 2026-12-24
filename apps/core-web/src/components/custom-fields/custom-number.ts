import type { TFunction } from 'i18next'
import { formatNumberDraft, parseLocalizedNumber } from '@/lib/localized-number'

/** Text for the field when a typed custom number cannot be saved; null when it can (empty clears the value). */
export function customNumberError(raw: string, field: string, language: string, t: TFunction<'common'>): string | null {
  if (!raw.trim()) return null
  const parsed = parseLocalizedNumber(raw, language)
  if (parsed.status === 'ok') return null
  if (parsed.status === 'invalid') return t('customFields.number.invalid', { field })
  return t('customFields.number.ambiguous', {
    field,
    grouped: formatNumberDraft(parsed.grouped, language),
    decimal: formatNumberDraft(parsed.decimal, language),
  })
}
