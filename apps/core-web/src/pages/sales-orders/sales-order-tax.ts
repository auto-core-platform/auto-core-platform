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

export interface TaxLine {
  /** Net line amount (quantity × unit price). */
  net: number
  /** VAT rate in percent; undefined until the server assigned the entity default. */
  rate: number | undefined
}

export interface TaxSummary {
  net: number
  buckets: Array<{ rate: number; net: number; tax: number }>
  tax: number
  gross: number
  /** False while some line has no rate yet, so no gross can be stated. */
  complete: boolean
}

const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100

/** Net / VAT per rate / gross, rounded per rate bucket like the invoice draft. */
export function summarizeTax(lines: TaxLine[]): TaxSummary {
  const byRate = new Map<number, number>()
  let net = 0
  let complete = true
  for (const line of lines) {
    const amount = Number.isFinite(line.net) ? round2(line.net) : 0
    net += amount
    if (line.rate === undefined) {
      complete = false
      continue
    }
    byRate.set(Number(line.rate), (byRate.get(Number(line.rate)) ?? 0) + amount)
  }
  const buckets = [...byRate.entries()]
    .sort(([a], [b]) => b - a)
    .map(([rate, bucketNet]) => ({ rate, net: round2(bucketNet), tax: round2((round2(bucketNet) * rate) / 100) }))
  const tax = round2(buckets.reduce((sum, bucket) => sum + bucket.tax, 0))
  const netTotal = round2(net)
  return { net: netTotal, buckets, tax, gross: round2(netTotal + tax), complete }
}
