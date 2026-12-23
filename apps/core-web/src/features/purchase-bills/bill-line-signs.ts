import { parseQuantityText } from '@/components/inventory/quantity-field'
import { formatNumber } from '@/lib/format'
import { parseEuroInput } from '@/lib/euro-input'
import type { BillLine } from './types'

/** Return, discount and deposit lines carry a negative quantity; the unit price stays positive (AUT-3263). */

/** A typed minus, also the typographic one (U+2212) and the dash some keyboards put in its place. */
const normalizeMinus = (text: string) => text.replace(/[\u2212\u2013]/g, '-')

/** "2,5" and "2.5" are 2.5 in every browser language; null when the text is not one plain number. */
export function parseLineQuantity(text: string): number | null {
  return parseQuantityText(normalizeMinus(text))
}

export function quantityInputValue(line: BillLine): string {
  return line.quantityText ?? formatNumber(line.quantity, { maximumFractionDigits: 3, useGrouping: false })
}

export function quantityUpdates(text: string): Pick<BillLine, 'quantity' | 'quantityText'> {
  return { quantityText: text, quantity: parseLineQuantity(text) ?? 0 }
}

export type QuantityIssue = 'required' | 'unreadable' | 'zero' | 'minusWithOrder'

/** Why the server would reject the quantity of this line; null when it is fine. */
export function lineQuantityIssue(line: BillLine): QuantityIssue | null {
  const text = line.quantityText?.trim()
  if (text === '') return 'required'
  if (text !== undefined && parseLineQuantity(text) === null) return 'unreadable'
  if (line.quantity === 0) return 'zero'
  return line.quantity < 0 && line.purchaseOrderItemId ? 'minusWithOrder' : null
}

/** A minus typed into the price field: refused with its own message, never dropped. */
export function hasMinusSign(text: string | undefined): boolean {
  return Boolean(text) && normalizeMinus(text!).includes('-')
}

/** Gross amount in cents, VAT rounded per line like the server does (IG, RC and third country carry none). */
export function grossCents(lines: BillLine[]): number {
  return lines.reduce((sum, line) => {
    const net = netCents(line)
    const rate = line.taxCode === 'DOMESTIC' ? line.taxRate : 0
    return sum + net + roundAwayFromZero((net * rate) / 100)
  }, 0)
}

/** Half up away from zero, as the server rounds a negative amount. */
function roundAwayFromZero(value: number): number {
  return Math.sign(value) * Math.round(Math.abs(value))
}

/** Line net like the server: exact product of quantity (3 decimals) and price (2 decimals), rounded once. */
export function netCents(line: Pick<BillLine, 'quantity' | 'unitCost'>): number {
  return roundAwayFromZero((Math.round(line.quantity * 1000) * Math.round(line.unitCost * 100)) / 1000)
}

/** True when minus lines bring a fully priced bill to 0 or below; the server rejects that. */
export function isTotalNotPositive(lines: BillLine[]): boolean {
  if (!lines.some((line) => line.quantity < 0)) return false
  return grossCents(lines) <= 0
}

export type SignedLineErrorKey = 'purchaseBills.form.quantityBlocked' | 'purchaseBills.form.totalNotPositive'

/** Blocks autosave, create and post. */
export function signedLineErrorKey(lines: BillLine[]): SignedLineErrorKey | null {
  if (lines.some((line) => lineQuantityIssue(line) !== null)) return 'purchaseBills.form.quantityBlocked'
  return isTotalNotPositive(lines) ? 'purchaseBills.form.totalNotPositive' : null
}

/** One VAT rate and tax code of the bill's positions; a discount is booked against exactly one of them. */
export interface DiscountTaxGroup {
  key: string
  taxRate: number
  taxCode: BillLine['taxCode']
  exportTaxRate?: BillLine['exportTaxRate']
  /** Net of the positive positions of this group: the base of a percent discount. */
  baseCents: number
}

/** IG and RC lines without a reference rate are stored with 19 %; other tax codes have none. */
function effectiveExportTaxRate({ taxCode, exportTaxRate }: BillLine): 19 | 7 | undefined {
  return taxCode === 'INTRA_COMMUNITY' || taxCode === 'REVERSE_CHARGE' ? (exportTaxRate ?? 19) : undefined
}

export function discountTaxGroups(lines: BillLine[]): DiscountTaxGroup[] {
  const groups = new Map<string, DiscountTaxGroup>()
  for (const line of lines) {
    const cents = netCents(line)
    if (cents <= 0) continue
    const { taxRate, taxCode } = line
    const exportTaxRate = effectiveExportTaxRate(line)
    const key = `${taxRate}|${taxCode}|${exportTaxRate ?? ''}`
    const group = groups.get(key) ?? { key, taxRate, taxCode, exportTaxRate, baseCents: 0 }
    groups.set(key, { ...group, baseCents: group.baseCents + cents })
  }
  return [...groups.values()]
}

export type DiscountMode = 'amount' | 'percent'
export type DiscountIssue = 'noPositions' | 'required' | 'unreadable' | 'percentTooHigh' | 'totalNotPositive'

type DiscountResult = { issue: DiscountIssue; cents: null } | { issue: null; cents: number }

function typedDiscountCents(mode: DiscountMode, text: string, baseCents: number): DiscountResult {
  if (!text.trim()) return { issue: 'required', cents: null }
  const value = mode === 'amount' ? parseEuroInput(text) : parseLineQuantity(text)
  if (value === null || value <= 0) return { issue: 'unreadable', cents: null }
  if (mode === 'amount') return { issue: null, cents: Math.round(value * 100) }
  if (value > 100) return { issue: 'percentTooHigh', cents: null }
  const cents = Math.round((baseCents * value) / 100)
  return cents > 0 ? { issue: null, cents } : { issue: 'unreadable', cents: null }
}

/** The discount line the dialog would add, or why it cannot be added. */
export function buildDiscountLine(
  lines: BillLine[],
  group: DiscountTaxGroup | undefined,
  mode: DiscountMode,
  text: string,
): { issue: DiscountIssue } | { issue: null; line: Omit<BillLine, 'tempId' | 'source' | 'description'> } {
  if (!group) return { issue: 'noPositions' }
  const typed = typedDiscountCents(mode, text, group.baseCents)
  if (typed.issue !== null) return { issue: typed.issue }
  const { taxRate, taxCode, exportTaxRate } = group
  const line = {
    quantity: -1,
    unitCost: typed.cents / 100,
    taxRate,
    taxCode,
    ...(exportTaxRate != null ? { exportTaxRate } : {}),
  }
  const total = grossCents([...lines, { ...line, tempId: '', source: 'manual', description: '' }])
  return total > 0 ? { issue: null, line } : { issue: 'totalNotPositive' }
}
