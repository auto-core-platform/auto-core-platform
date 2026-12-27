import { formatPercent } from '@/lib/format'
import { formatUnitPrice, lineNetCents } from '@/lib/unit-price'
import type { BillLine } from './types'

export interface PriceDeviation {
  /** Invoice minus order unit cost, at unit price precision (4 decimals); never 0. */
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

const toUnits = (value: number) => Math.round(value * 10_000)

export function getPriceDeviation(
  line: Pick<BillLine, 'unitCost' | 'orderUnitCost'>,
): PriceDeviation | null {
  if (line.orderUnitCost == null) return null
  const delta = toUnits(line.unitCost) - toUnits(line.orderUnitCost)
  if (delta === 0) return null
  return {
    delta: delta / 10_000,
    percent: line.orderUnitCost > 0 ? (delta / toUnits(line.orderUnitCost)) * 100 : null,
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
    const cents = lineNetCents(line.quantity, deviation.delta)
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
  return `${value > 0 ? '+' : ''}${formatUnitPrice(value)}`
}

export function formatSignedPercent(value: number): string {
  return `${value > 0 ? '+' : ''}${formatPercent(value)}`
}
