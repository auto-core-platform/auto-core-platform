import { formatQuantityLocalized } from '@/lib/format'

// German spellings plus the English UI's own format. The import asks about a lone "1.200" itself.
const GERMAN_GROUPED = /^[+-]?[1-9]\d{0,2}([. ])\d{3}(?:\1\d{3})*(?:,\d+)?$/
const ENGLISH_GROUPED_IN_GERMAN = /^[+-]?[1-9]\d{0,2}(?:(?:,\d{3}){2,}|(?:,\d{3})+\.\d+)$/
const ENGLISH_GROUPED = /^[+-]?[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/
const PLAIN = /^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)$/
/** "1.200" in the English UI: 1.2 in English writing, 1200 in German writing. */
const DOT_AND_THREE_DIGITS = /^[+-]?[1-9]\d{0,2}\.\d{3}$/

export type ParsedNumber =
  | { status: 'ok'; value: number }
  | { status: 'ambiguous'; grouped: number; decimal: number }
  | { status: 'invalid' }

function toResult(dotted: string): ParsedNumber {
  const value = Number(dotted)
  return Number.isFinite(value) ? { status: 'ok', value } : { status: 'invalid' }
}

/**
 * Reads a typed number: "1.200" and "1 200" are 1200, "12,5" and "12.5" are 12.5.
 * The English UI also reads "1,200" as 1200 and asks about "1.200" instead of guessing.
 */
export function parseLocalizedNumber(raw: string, language: string): ParsedNumber {
  const text = raw.trim().replace(/\s/g, ' ')
  if (language.startsWith('en')) {
    if (DOT_AND_THREE_DIGITS.test(text)) {
      return { status: 'ambiguous', grouped: Number(text.replace('.', '')), decimal: Number(text) }
    }
    if (ENGLISH_GROUPED.test(text)) return toResult(text.replace(/,/g, ''))
  }
  if (GERMAN_GROUPED.test(text)) return toResult(text.replace(/[. ]/g, '').replace(',', '.'))
  if (ENGLISH_GROUPED_IN_GERMAN.test(text)) return toResult(text.replace(/,/g, ''))
  if (PLAIN.test(text)) return toResult(text.replace(',', '.'))
  return { status: 'invalid' }
}

/** Editable text of a stored number, without grouping, that `parseLocalizedNumber` reads back unchanged. */
export function formatNumberDraft(value: number, language: string): string {
  const text = formatQuantityLocalized(value, language, { maximumFractionDigits: 20, useGrouping: false })
  // A fourth decimal keeps the English "1.125" from reading as a grouped number.
  return language.startsWith('en') && DOT_AND_THREE_DIGITS.test(text) ? `${text}0` : text
}

/** Read-only text of a stored number in the UI language: "1.200" and "12,5" in German. */
export function formatNumberDisplay(value: number, language: string): string {
  return formatQuantityLocalized(value, language, { maximumFractionDigits: 20 })
}
