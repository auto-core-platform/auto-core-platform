import type { QueryClient } from '@tanstack/react-query'
import { vehicleGewaehrleistungKeys } from './vehicle-stock'

/**
 * A booked or cancelled order changes the stand of a warranty-due case (AUT-3663). The infinite list never refetches by
 * itself (ADR-0035), so its cached pages are dropped and the next visit loads them anew. A list on screen is only
 * marked outdated.
 */
export function dropGewaehrleistungDueLists(queryClient: QueryClient): void {
  queryClient.removeQueries({ queryKey: vehicleGewaehrleistungKeys.all, type: 'inactive' })
  void queryClient.invalidateQueries({ queryKey: vehicleGewaehrleistungKeys.all })
}
