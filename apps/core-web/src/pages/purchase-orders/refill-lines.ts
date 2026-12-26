import type { ReplenishmentLine } from '@/api/replenishment'
import { parseDecimalInput } from '@/lib/decimal-input'
import type { ProposalLine } from './shortage-groups'

/** A replenishment proposal in the shape the vendor proposal of the queue works on; the article is the line key. */
export type RefillLine = ProposalLine & ReplenishmentLine

export function toRefillLine(line: ReplenishmentLine): RefillLine {
  return {
    ...line,
    workshopTaskLineItemId: line.catalogItemId,
    catalogItemBrandId: line.brandId,
    suggestedVendorIds: line.vendorCosts.map((cost) => cost.vendorId),
  }
}

/** The typed order quantity; null unless above zero, whole for pieces and sets. */
export function parseOrderQuantity(text: string, unit: string): number | null {
  const value = parseDecimalInput(text)
  if (value === null || value <= 0) return null
  return (unit === 'pcs' || unit === 'set') && !Number.isInteger(value) ? null : value
}
