import type { ReplenishmentLine } from '@/api/replenishment'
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
