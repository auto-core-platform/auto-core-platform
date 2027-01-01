import type { DiscountType } from '@/api/types'

/**
 * The one money calculation in the web (AUT-2632). It mirrors the server
 * (`computeStandardInvoiceBilledLineAmounts` / `buildTaxBreakdown`): each line is rounded half-up to
 * cents, the document net is the sum of the rounded lines, and VAT is rounded half-up once per tax rate.
 * Amounts of an existing invoice come from the server (`net_amount`); this module is only for documents
 * that do not exist yet (order, estimate preview).
 */

/** Drops binary floating-point noise (e.g. 144.49499999999998) before rounding. */
function clean(value: number): number {
  return Number(value.toPrecision(14))
}

/** Rounds an amount in euros to whole cents, half up (away from zero). */
export function roundCents(amount: number): number {
  if (!Number.isFinite(amount)) return 0
  const cents = clean(amount * 100)
  // `|| 0`: a tiny negative amount gives 0, not -0 (shown as "-0,00").
  return (cents < 0 ? -Math.round(-cents) : Math.round(cents)) || 0
}

/** Rounds an amount in euros to two decimals, half up. */
export function roundMoney(amount: number): number {
  return roundCents(amount) / 100
}

export function centsToMoney(cents: number): number {
  return cents / 100
}

export interface MoneyLineInput {
  id: string
  quantity: number
  unitPrice: number
  /** Set on lines priced incl. VAT: quantity × this is what the customer pays (AUT-3986). */
  grossUnitPrice?: number | null
  /** VAT rate in percent. */
  taxRate: number
  discountType?: DiscountType | null
  discountValue?: number | null
  /** AUT-644: taxable value of an old part: taxed on top, not part of the net. */
  coreValueNet?: number | null
}

export interface MoneyGlobalDiscount {
  type: DiscountType | null | undefined
  value: number | null | undefined
}

export interface MoneyTaxBucket {
  rate: number
  netCents: number
  taxCents: number
  grossCents: number
}

export interface MoneyTotals {
  /** Rounded net per line (after line and global discount), in input order. */
  lineNetCents: number[]
  buckets: MoneyTaxBucket[]
  netCents: number
  taxCents: number
  /** Net + VAT, plus the rounding of gross-priced lines. */
  grossCents: number
}

/**
 * Line amounts and discounts are calculated in whole ten-millionths of a euro: quantity (3 decimals) x unit price
 * (4 decimals) has at most 7, so sums and differences are exact, as the server's decimals are.
 */
const UNITS_PER_EURO = 10_000_000
const UNITS_PER_CENT = 100_000n

function toUnits(amount: number): bigint {
  return Number.isFinite(amount) ? BigInt(Math.round(amount * UNITS_PER_EURO)) : 0n
}

function fromUnits(units: bigint): number {
  return Number(units) / UNITS_PER_EURO
}

const abs = (value: bigint) => (value < 0n ? -value : value)

/** value / divisor, rounded half up (away from zero); the divisor is positive. */
function divideHalfUp(value: bigint, divisor: bigint): bigint {
  const rounded = (abs(value) * 2n + divisor) / (divisor * 2n)
  return value < 0n ? -rounded : rounded
}

/** `percent` of an amount in units, rounded half up to whole cents. */
function percentOfUnits(units: bigint, percent: number): bigint {
  const tenThousandths = BigInt(Math.round(percent * 10_000))
  return divideHalfUp(units * tenThousandths, 1_000_000n * UNITS_PER_CENT) * UNITS_PER_CENT
}

function discountUnits(
  base: bigint,
  type: DiscountType | null | undefined,
  value: number | null | undefined,
): bigint {
  // AUT-4378: a deduction (negative) has nothing to discount.
  if (base <= 0n || !type || value === null || value === undefined || !(value > 0)) return 0n
  // As on the server: a fixed amount stops at the line, a percentage is rounded to cents even past the line.
  // Over 100 % cannot be saved; while it is typed the preview shows it as 100 %.
  if (type === 'PERCENTAGE') return percentOfUnits(base, Math.min(value, 100))
  const flat = toUnits(value)
  return flat < base ? flat : base
}

/** Quantity × unit price, unrounded, before any discount. */
export function lineGrossAmount(line: Pick<MoneyLineInput, 'quantity' | 'unitPrice'>): number {
  return clean(line.quantity * line.unitPrice)
}

function lineNetUnits(line: MoneyLineInput): bigint {
  const base = toUnits(lineGrossAmount(line))
  return base - discountUnits(base, line.discountType, line.discountValue)
}

/** Line net after the line discount, not yet rounded and before the global discount. */
export function lineNetBeforeGlobalDiscount(line: MoneyLineInput): number {
  const units = lineNetUnits(line)
  // Less than half a cent below zero rounds to 0 everywhere; do not let it show as "-0,00".
  return units < 0n && -units * 2n < UNITS_PER_CENT ? 0 : fromUnits(units)
}

/** Line net after the line discount, rounded half up to cents. Callers do not round it again. */
export function roundedLineNet(line: MoneyLineInput): number {
  return centsToMoney(Number(divideHalfUp(lineNetUnits(line), UNITS_PER_CENT)))
}

/** Sum of the rounded line nets (without a document discount; with one use `computeMoneyTotals`). */
export function sumRoundedLineNets(lines: MoneyLineInput[]): number {
  return centsToMoney(lines.reduce((sum, line) => sum + roundCents(roundedLineNet(line)), 0))
}

/** The server's decimals keep 20 significant digits; the split of a document discount depends on it. */
const SIGNIFICANT_DIGITS = 20

/** A decimal number: `digits` x 10^-`scale`. */
type Fraction = { digits: bigint; scale: number }

function toSignificantDigits({ digits, scale }: Fraction): Fraction {
  const excess = String(abs(digits)).length - SIGNIFICANT_DIGITS
  if (excess <= 0) return { digits, scale }
  return { digits: divideHalfUp(digits, 10n ** BigInt(excess)), scale: scale - excess }
}

/** amount / subtotal x total, rounded after each step as the server does it; in units. */
function discountShare(amount: bigint, subtotal: bigint, total: bigint): Fraction {
  if (amount === 0n) return { digits: 0n, scale: 0 }
  let scale = SIGNIFICANT_DIGITS + String(subtotal).length - String(abs(amount)).length
  // The quotient must have exactly 20 digits before it is rounded.
  if ((abs(amount) * 10n ** BigInt(scale)) / subtotal >= 10n ** BigInt(SIGNIFICANT_DIGITS)) scale -= 1
  const quotient = divideHalfUp(amount * 10n ** BigInt(scale), subtotal)
  return toSignificantDigits({ digits: quotient * total, scale })
}

/** A share of the document discount: whole cents (rounded down, in units) and what is left of it. */
function splitShare({ digits, scale }: Fraction): { floored: bigint; remainder: Fraction } {
  const perCent = UNITS_PER_CENT * 10n ** BigInt(scale)
  let cents = digits / perCent
  if (digits < cents * perCent) cents -= 1n
  return { floored: cents * UNITS_PER_CENT, remainder: { digits: digits - cents * perCent, scale } }
}

function compareFractions(a: Fraction, b: Fraction): number {
  const scale = Math.max(a.scale, b.scale)
  const difference = a.digits * 10n ** BigInt(scale - a.scale) - b.digits * 10n ** BigInt(scale - b.scale)
  if (difference === 0n) return 0
  return difference > 0n ? 1 : -1
}

/** The whole document discount in units; 0 when there is none to give. */
function documentDiscountUnits(subtotal: bigint, global: MoneyGlobalDiscount | undefined): bigint {
  if (!global?.type || global.value === null || global.value === undefined || subtotal <= 0n) return 0n
  // As for a line: over 100 % cannot be saved, so while it is typed it counts as 100 %.
  if (global.type === 'PERCENTAGE') return percentOfUnits(subtotal, Math.min(global.value, 100))
  const flat = toUnits(global.value)
  return flat < subtotal ? flat : subtotal
}

/** Splits the global discount over the lines by share; leftover cents go to the largest remainders. */
function allocateGlobalDiscount(
  lines: MoneyLineInput[],
  preDiscount: bigint[],
  global: MoneyGlobalDiscount | undefined,
): bigint[] {
  const subtotal = preDiscount.reduce((sum, amount) => sum + amount, 0n)
  const total = documentDiscountUnits(subtotal, global)
  if (total === 0n) return preDiscount
  const shares = preDiscount.map((amount, index) => ({
    index,
    ...splitShare(discountShare(amount, subtotal, total)),
  }))
  // Like the server, a leftover of half a cent still hands out one cent.
  let remaining = total - shares.reduce((sum, share) => sum + share.floored, 0n)
  const extra = new Set<number>()
  const byRemainder = [...shares].sort(
    (a, b) =>
      compareFractions(b.remainder, a.remainder) || lines[a.index].id.localeCompare(lines[b.index].id),
  )
  for (const share of byRemainder) {
    if (remaining <= 0n) break
    extra.add(share.index)
    remaining -= UNITS_PER_CENT
  }
  return preDiscount.map(
    (amount, index) => amount - shares[index].floored - (extra.has(index) ? UNITS_PER_CENT : 0n),
  )
}

/**
 * Cents between net + VAT and the agreed amounts of the gross-priced lines, as the server's
 * `computeGrossPriceRounding`: a discount reduces the agreed amount by its net and the VAT on it.
 */
function grossPriceRoundingCents(lines: MoneyLineInput[], lineNetCents: number[]): number {
  let targetCents = 0
  const netByRate = new Map<number, number>()
  lines.forEach((line, index) => {
    const netCents = lineNetCents[index]
    if (line.grossUnitPrice == null || netCents === 0) return
    const discountCents = roundCents(lineGrossAmount(line)) - netCents
    targetCents +=
      roundCents(line.quantity * line.grossUnitPrice) - discountCents - taxCentsOf(discountCents, line.taxRate)
    netByRate.set(line.taxRate, (netByRate.get(line.taxRate) ?? 0) + netCents)
  })
  return [...netByRate].reduce((rest, [rate, netCents]) => rest - netCents - taxCentsOf(netCents, rate), targetCents)
}

function taxCentsOf(netCents: number, rate: number): number {
  return roundCents((netCents / 100) * (rate / 100))
}

/** Net per line (rounded to cents) plus net / VAT per tax rate / gross, as the server states them. */
export function computeMoneyTotals(lines: MoneyLineInput[], global?: MoneyGlobalDiscount): MoneyTotals {
  const preDiscount = lines.map(lineNetUnits)
  const lineNetCents = allocateGlobalDiscount(lines, preDiscount, global).map((units) =>
    Number(divideHalfUp(units, UNITS_PER_CENT)),
  )

  const netByRate = new Map<number, number>()
  const coreTaxByRate = new Map<number, number>()
  lines.forEach((line, index) => {
    netByRate.set(line.taxRate, (netByRate.get(line.taxRate) ?? 0) + lineNetCents[index])
    const coreTax = taxCentsOf(roundCents(line.coreValueNet ?? 0), line.taxRate)
    coreTaxByRate.set(line.taxRate, (coreTaxByRate.get(line.taxRate) ?? 0) + coreTax)
  })
  const buckets = [...netByRate.entries()]
    .sort(([a], [b]) => a - b)
    .map(([rate, netCents]) => {
      const taxCents = taxCentsOf(netCents, rate) + (coreTaxByRate.get(rate) ?? 0)
      return { rate, netCents, taxCents, grossCents: netCents + taxCents }
    })
  const netCents = buckets.reduce((sum, bucket) => sum + bucket.netCents, 0)
  const taxCents = buckets.reduce((sum, bucket) => sum + bucket.taxCents, 0)
  const grossCents = netCents + taxCents + grossPriceRoundingCents(lines, lineNetCents)
  return { lineNetCents, buckets, netCents, taxCents, grossCents }
}
