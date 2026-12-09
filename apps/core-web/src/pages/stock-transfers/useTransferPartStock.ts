import { useInventoryStockAtSite } from '@/api/inventory'
import { availabilityByItem, sortByAvailability } from './stock-transfer-availability'

/** Stock at the source (and destination) site for the search results, and at the source for the draft lines. */
export function useTransferPartStock<T extends { id: string }>(
  open: boolean,
  fromSiteId: string,
  toSiteId: string,
  resultsData: T[] | undefined,
  lines: { catalogItemId: string }[],
) {
  const results = resultsData ?? []
  const resultIds = results.map((item) => item.id)
  const { data: sourceResultStock } = useInventoryStockAtSite(fromSiteId, resultIds, open)
  const { data: destResultStock } = useInventoryStockAtSite(toSiteId, resultIds, open)
  // Own query for the draft lines, so their warning does not flicker while the search text changes.
  const { data: sourceLineStock } = useInventoryStockAtSite(
    fromSiteId,
    lines.map((line) => line.catalogItemId),
    open,
  )
  const sourceResultAvailable = availabilityByItem(sourceResultStock)

  return {
    sortedResults: sortByAvailability(results, sourceResultAvailable),
    sourceResultAvailable,
    destResultAvailable: availabilityByItem(destResultStock),
    sourceLineAvailable: availabilityByItem(sourceLineStock),
  }
}
