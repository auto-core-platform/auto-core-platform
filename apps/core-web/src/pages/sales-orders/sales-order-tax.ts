import { roundMoney } from '@/lib/money'

/** VAT rates per legal entity country, keyed by the country's default rate (mirrors the API policy: AT 20/13/10/0, DE 19/7/0). */
const ALLOWED_RATES_BY_DEFAULT_RATE: Record<number, readonly number[]> = {
  20: [20, 13, 10, 0],
  19: [19, 7, 0],
}

/** Rates a line may carry, inferred from a non-zero rate the server already assigned; empty while none is known. */
export function allowedRatesFor(knownRates: ReadonlyArray<number | undefined>): readonly number[] {
  for (const rate of knownRates) {
    // 0 % is in every list and says nothing about the country.
    if (rate === undefined || Number(rate) === 0) continue
    const list = Object.values(ALLOWED_RATES_BY_DEFAULT_RATE).find((rates) => rates.includes(Number(rate)))
    if (list) return list
  }
  return []
}

/** True when the lines carry different rates: only then the rate of a line says something. */
export function hasMixedRates(rates: ReadonlyArray<number | undefined>): boolean {
  return new Set(rates.filter((rate) => rate !== undefined).map(Number)).size > 1
}

export interface TaxLine {
  /** Net line amount (quantity × unit price). */
  net: number
  /** VAT rate in percent; undefined until the server assigned the entity default. */
  rate: number | undefined
  /** Set on a line billed at a gross price (loaner fee): the invoice keeps that price to the cent. */
  atGross?: { quantity: number; unitPrice: number; grossUnitPrice: number }
}

export interface TaxSummary {
  net: number
  buckets: Array<{ rate: number; net: number; tax: number }>
  tax: number
  gross: number
  /** False while some line has no rate yet, so no gross can be stated. */
  complete: boolean
}


/** What the gross-priced lines add to net + VAT, as the invoice's rounding row does. */
function grossPriceRounding(lines: TaxLine[]): number {
  const netByRate = new Map<number, number>()
  let target = 0
  for (const { net, rate, atGross } of lines) {
    // Like the invoice, a line discounted to nothing adds nothing.
    if (!atGross || rate === undefined || !Number.isFinite(net) || roundMoney(net) === 0) continue
    const amount = roundMoney(net)
    const discount = roundMoney(roundMoney(atGross.quantity * atGross.unitPrice) - amount)
    target += roundMoney(atGross.quantity * atGross.grossUnitPrice) - roundMoney(discount + roundMoney((discount * rate) / 100))
    netByRate.set(Number(rate), (netByRate.get(Number(rate)) ?? 0) + amount)
  }
  let billed = 0
  for (const [rate, net] of netByRate) billed += roundMoney(net) + roundMoney((roundMoney(net) * rate) / 100)
  return roundMoney(target - billed)
}

/** Net / VAT per rate / gross, rounded per rate bucket like the invoice draft. */
export function summarizeTax(lines: TaxLine[]): TaxSummary {
  const byRate = new Map<number, number>()
  let net = 0
  let complete = true
  for (const line of lines) {
    const amount = Number.isFinite(line.net) ? roundMoney(line.net) : 0
    net += amount
    if (line.rate === undefined) {
      complete = false
      continue
    }
    byRate.set(Number(line.rate), (byRate.get(Number(line.rate)) ?? 0) + amount)
  }
  const buckets = [...byRate.entries()]
    .sort(([a], [b]) => b - a)
    .map(([rate, bucketNet]) => ({ rate, net: roundMoney(bucketNet), tax: roundMoney((roundMoney(bucketNet) * rate) / 100) }))
  const tax = roundMoney(buckets.reduce((sum, bucket) => sum + bucket.tax, 0))
  const netTotal = roundMoney(net)
  return { net: netTotal, buckets, tax, gross: roundMoney(netTotal + tax + grossPriceRounding(lines)), complete }
}
