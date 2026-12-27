import { parseEuroInput } from '@/lib/euro-input'
import { formatCurrency, formatNumber } from '@/lib/format'

/** AUT-3264: purchase unit prices keep 4 decimals; line and total amounts stay at cents. */
export const UNIT_PRICE_DECIMALS = 4

const DECIMAL_COMMA = /^(\d{1,3}(\.\d{3})+|\d+),(\d*)$/
/** "0.034" or "39.5": a dot that cannot be a thousands separator. */
const DECIMAL_DOT = /^(0\.(\d*)|\d+\.(\d{1,2}|\d{4,}))$/

/** Decimals typed after the decimal separator; 0 for whole numbers, grouped thousands and other text. */
function typedDecimals(text: string): number {
  if (DECIMAL_COMMA.test(text)) return text.length - text.indexOf(',') - 1
  if (DECIMAL_DOT.test(text)) return text.length - text.indexOf('.') - 1
  return 0
}

const compact = (raw: string) => raw.replace(/\s/g, '')

/** True for a readable price with more decimals than can be stored; the field marks it while typing. */
export function hasTooManyPriceDecimals(raw: string): boolean {
  return typedDecimals(compact(raw)) > UNIT_PRICE_DECIMALS
}

/**
 * Unit price typed in German or English style: "0,034", "0.034", "1.250" (= 1250), "1.250,5".
 * Null when empty, malformed or with more than 4 decimals; never rounded.
 */
export function parseUnitPrice(raw: string): number | null {
  const text = compact(raw)
  const decimals = typedDecimals(text)
  if (decimals === 0) return parseEuroInput(text)
  if (decimals > UNIT_PRICE_DECIMALS) return null
  if (DECIMAL_COMMA.test(text)) return Number(text.replace(/\./g, '').replace(',', '.'))
  return Number(text)
}

/** Unit price for display: at least 2 decimals, up to 4 ("€ 0,034"). */
export function formatUnitPrice(value: number | string | null | undefined, currency = 'EUR'): string {
  return formatCurrency(value, currency, { minimumFractionDigits: 2, maximumFractionDigits: UNIT_PRICE_DECIMALS })
}

/** Field text of a stored unit price: 1200 -> "1200,00", 0.034 -> "0,034". */
export function unitPriceToText(value: number | string): string {
  return formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: UNIT_PRICE_DECIMALS, useGrouping: false })
}

/** Net of one line in whole cents, half-up like the server; computed in integers so no float error moves a cent. */
export function lineNetCents(quantity: number, unitPrice: number): number {
  const units = Math.round(quantity * 1000) * Math.round(unitPrice * 10_000)
  return Math.sign(units) * Math.round(Math.abs(units) / 100_000)
}

const ENGLISH_UNIT_PRICE = /^([1-9]\d{0,2}(,\d{3})+|\d+)(\.\d*)?$/

/** Unit price typed in the format of the UI language; English reads "1,500.034" and rejects German writing. */
export function parseLocalizedUnitPrice(raw: string, language: string): number | null {
  if (!language.startsWith('en')) return parseUnitPrice(raw)
  const text = compact(raw)
  if (!ENGLISH_UNIT_PRICE.test(text) || (text.split('.')[1]?.length ?? 0) > UNIT_PRICE_DECIMALS) return null
  return Number(text.replace(/,/g, ''))
}

/**
 * A stored price as field text. "0.034" and "12.345" get a comma, so the German reading
 * never takes the dot for a thousands separator.
 */
export function storedUnitPriceText(value: number | string): string {
  return String(value).replace(/^(\d+)\.(\d{3,})$/, '$1,$2')
}
