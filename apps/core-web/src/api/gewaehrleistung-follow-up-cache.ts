import type { QueryClient, QueryKey } from '@tanstack/react-query'
import { patchRecordInCache } from '@/lib/optimistic-record-patch'
import type { FollowUpEntry } from './follow-up'
import { vehicleGewaehrleistungKeys, type GewaehrleistungFollowUpStand } from './vehicle-stock'

type Row = Record<string, unknown>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The stand a cached list was requested with: the unpaged key carries it, the cursor key holds it in its params. */
function standOfKey(key: QueryKey): GewaehrleistungFollowUpStand | undefined {
  if (key[1] === 'due') return key[3] as GewaehrleistungFollowUpStand
  if (key[1] === 'cursor' && isRecord(key[2])) return key[2].followUpStand as GewaehrleistungFollowUpStand | undefined
  return undefined
}

/** True when a case with this entry still belongs into a list requested with `stand`. */
export function standIncludesEntry(stand: GewaehrleistungFollowUpStand | undefined, status: FollowUpEntry['status']): boolean {
  switch (stand) {
    case 'ACTIVE':
      return status !== 'DONE'
    case 'OPEN':
      return false
    case 'IN_PROGRESS':
    case 'DONE':
      return stand === status
    default:
      return true
  }
}

function withoutRow(rows: unknown[], id: string): unknown[] {
  return rows.filter((row) => !(isRecord(row) && row.id === id))
}

function removeRow(cache: unknown, id: string): unknown {
  if (!isRecord(cache)) return cache
  if (Array.isArray(cache.data)) return { ...cache, data: withoutRow(cache.data, id) }
  if (Array.isArray(cache.pages)) return { ...cache, pages: cache.pages.map((page) => removeRow(page, id)) }
  return cache
}

/**
 * Shows a saved entry in every cached list of the warranty-due list at once: the row takes the new stand, or leaves
 * the list when its stand no longer matches the list's filter (a finished case leaves "offen und in Bearbeitung").
 * Infinite lists never refetch on their own (ADR-0035), so without this the saved result would not show.
 */
export function applyFollowUpToCachedLists(queryClient: QueryClient, saleId: string, entry: FollowUpEntry): void {
  for (const [key, cache] of queryClient.getQueriesData({ queryKey: vehicleGewaehrleistungKeys.all })) {
    const stand = standOfKey(key)
    if (stand === undefined) continue
    queryClient.setQueryData(
      key,
      standIncludesEntry(stand, entry.status)
        ? patchRecordInCache(cache, saleId, { follow_up: entry, stand: entry.status } satisfies Row)
        : removeRow(cache, saleId),
    )
  }
}
