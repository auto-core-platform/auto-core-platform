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
  return cents < 0 ? -Math.round(-cents) : Math.round(cents)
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

function discountAmount(
  base: number,
  type: DiscountType | null | undefined,
  value: number | null | undefined,
): number {
  // AUT-4378: a deduction (negative) has nothing to discount.
  if (!(base > 0) || !type || value === null || value === undefined || !(value > 0)) return 0
  if (type === 'PERCENTAGE') return Math.min(base, roundMoney((base * value) / 100))
  return Math.min(base, value)
}

/** Quantity × unit price, unrounded, before any discount. */
export function lineGrossAmount(line: Pick<MoneyLineInput, 'quantity' | 'unitPrice'>): number {
  return clean(line.quantity * line.unitPrice)
}

/** Line net after the line discount, not yet rounded and before the global discount. */
export function lineNetBeforeGlobalDiscount(line: MoneyLineInput): number {
  const base = lineGrossAmount(line)
  return base - discountAmount(base, line.discountType, line.discountValue)
}

/** Splits the global discount over the lines by share; leftover cents go to the largest remainders. */
function allocateGlobalDiscount(
  lines: MoneyLineInput[],
  preDiscount: number[],
  global: MoneyGlobalDiscount | undefined,
): number[] {
  const subtotal = preDiscount.reduce((sum, amount) => sum + amount, 0)
  if (!global?.type || global.value === null || global.value === undefined || !(subtotal > 0)) {
    return preDiscount
  }
  const total =
    global.type === 'PERCENTAGE'
      ? roundMoney((subtotal * global.value) / 100)
      : Math.min(global.value, subtotal)
  const shares = preDiscount.map((amount, index) => {
    const share = (amount / subtotal) * total
    const floored = Math.floor(clean(share * 100)) / 100
    return { index, floored, remainder: share - floored }
  })
  let remainingCents = roundCents(total - shares.reduce((sum, s) => sum + s.floored, 0))
  const extra = new Set<number>()
  const byRemainder = [...shares].sort(
    (a, b) => b.remainder - a.remainder || lines[a.index].id.localeCompare(lines[b.index].id),
  )
  for (const share of byRemainder) {
    if (remainingCents <= 0) break
    extra.add(share.index)
    remainingCents -= 1
  }
  return preDiscount.map(
    (amount, index) => amount - shares[index].floored - (extra.has(index) ? 0.01 : 0),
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
  const preDiscount = lines.map(lineNetBeforeGlobalDiscount)
  const lineNetCents = allocateGlobalDiscount(lines, preDiscount, global).map(roundCents)

  const netByRate = new Map<number, number>()
  lines.forEach((line, index) => {
    netByRate.set(line.taxRate, (netByRate.get(line.taxRate) ?? 0) + lineNetCents[index])
  })
  const buckets = [...netByRate.entries()]
    .sort(([a], [b]) => a - b)
    .map(([rate, netCents]) => {
      const taxCents = taxCentsOf(netCents, rate)
      return { rate, netCents, taxCents, grossCents: netCents + taxCents }
    })
  const netCents = buckets.reduce((sum, bucket) => sum + bucket.netCents, 0)
  const taxCents = buckets.reduce((sum, bucket) => sum + bucket.taxCents, 0)
  const grossCents = netCents + taxCents + grossPriceRoundingCents(lines, lineNetCents)
  return { lineNetCents, buckets, netCents, taxCents, grossCents }
}
