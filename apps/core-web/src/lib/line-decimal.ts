import { exceedsLineItemLimit } from '@/components/workshop/task-line-item-limits'
import { parseEuroInput } from '@/lib/euro-input'

/** Quantity of a line (up to 3 decimals) or a money amount (up to 2 decimals). */
export type LineDecimalKind = 'qty' | 'price'

export type LineDecimalError = 'required' | 'format' | 'tooLarge'

export type LineDecimal = { value: number; error: null } | { value: number; error: LineDecimalError }

/** "1.500" is fifteen hundred, "0.500" is a half: a thousands group never starts with 0. */
const GROUPED_QTY = /^[1-9]\d{0,2}(\.\d{3})+(,\d{0,3})?$/
const PLAIN_QTY = /^(\d+([.,]\d{0,3})?|[.,]\d{1,3})$/

function parseQuantity(text: string): number | null {
  if (GROUPED_QTY.test(text)) return Number(text.replace(/\./g, '').replace(',', '.'))
  return PLAIN_QTY.test(text) ? Number(text.replace(',', '.')) : null
}

const invalid = (error: LineDecimalError): LineDecimal => ({ value: Number.NaN, error })

/**
 * Reads a typed quantity or amount in German or English style ("1.200,50"). Nothing is corrected or
 * guessed: unreadable text gives NaN and an error. A minus sign is kept, so the line rules decide.
 */
export function parseLineDecimal(kind: LineDecimalKind, raw: string): LineDecimal {
  const text = raw.trim()
  if (text === '') return invalid('required')
  const negative = text.startsWith('-')
  const digits = negative ? text.slice(1) : text
  const magnitude = kind === 'price' ? parseEuroInput(digits) : parseQuantity(digits)
  if (magnitude === null) return invalid('format')
  if (exceedsLineItemLimit(kind, magnitude)) return invalid('tooLarge')
  return { value: negative ? -magnitude : magnitude, error: null }
}

/** German field text of a stored value: "1.200,00" for amounts, "1.500" or "1,5" for quantities. */
export function formatLineDecimal(kind: LineDecimalKind, value: number): string {
  if (!Number.isFinite(value)) return ''
  const fixed = Math.abs(value).toFixed(kind === 'price' ? 2 : 3)
  const [int = '0', fraction = ''] = fixed.split('.')
  const decimals = kind === 'price' ? fraction : fraction.replace(/0+$/, '')
  const grouped = int.replace(/\B(?=(\d{3})+$)/g, '.')
  return `${value < 0 ? '-' : ''}${grouped}${decimals ? `,${decimals}` : ''}`
}
