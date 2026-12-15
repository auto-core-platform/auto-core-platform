import { formatCurrency, formatPercent } from '@/lib/format'
import type { BillLine } from './types'

export interface PriceDeviation {
  /** Invoice minus order unit cost, rounded to cents; never 0. */
  delta: number
  /** Deviation relative to the order unit cost; null when the order cost is 0. */
  percent: number | null
}

export interface PriceDeviationSummary {
  count: number
  /** Sum over qty × delta of all lines that are more expensive than ordered. */
  total: number
  /** Number of lines cheaper than ordered. */
  cheaperCount: number
  /** Sum over qty × delta of all cheaper lines; negative or 0. */
  cheaperTotal: number
}

const toCents = (value: number) => Math.round(value * 100)

export function getPriceDeviation(
  line: Pick<BillLine, 'unitCost' | 'orderUnitCost'>,
): PriceDeviation | null {
  if (line.orderUnitCost == null) return null
  const deltaCents = toCents(line.unitCost) - toCents(line.orderUnitCost)
  if (deltaCents === 0) return null
  return {
    delta: deltaCents / 100,
    percent: line.orderUnitCost > 0 ? (deltaCents / toCents(line.orderUnitCost)) * 100 : null,
  }
}

export function summarizePriceDeviations(lines: BillLine[]): PriceDeviationSummary {
  let count = 0
  let totalCents = 0
  let cheaperCount = 0
  let cheaperCents = 0
  for (const line of lines) {
    const deviation = getPriceDeviation(line)
    if (!deviation) continue
    const cents = Math.round(deviation.delta * 100 * line.quantity)
    if (deviation.delta > 0) {
      count += 1
      totalCents += cents
    } else {
      cheaperCount += 1
      cheaperCents += cents
    }
  }
  return { count, total: totalCents / 100, cheaperCount, cheaperTotal: cheaperCents / 100 }
}

export function formatSignedCurrency(value: number): string {
  return `${value > 0 ? '+' : ''}${formatCurrency(value)}`
}

export function formatSignedPercent(value: number): string {
  return `${value > 0 ? '+' : ''}${formatPercent(value)}`
}
