import type { QueryClient, QueryKey } from '@tanstack/react-query'
import { viennaToday } from '@/lib/remaining-days'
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
export function standIncludesEntry(
  stand: GewaehrleistungFollowUpStand | undefined,
  status: FollowUpEntry['status'],
  followUpOn?: string | null,
): boolean {
  const due = Boolean(followUpOn) && (followUpOn as string) <= viennaToday()
  switch (stand) {
    case 'ACTIVE':
      return status !== 'DONE' || due
    case 'FOLLOW_UP_DUE':
      return due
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

/** Cursor lists in the default order keep cases with a future day at the end (see the API). */
function sinksInList(key: QueryKey, followUpOn: string | null): boolean {
  if (key[1] !== 'cursor' || !isRecord(key[2]) || key[2].sortDirection === 'desc') return false
  return (followUpOn ?? '') > viennaToday()
}

/** A loaded row that waits for its day: the second segment of the cursor list. */
function waitsForDay(row: Row): boolean {
  return isRecord(row.follow_up) && String(row.follow_up.follow_up_on ?? '') > viennaToday()
}

/** The order inside a segment, like the API: end day, then id. */
function servedBefore(a: Row, b: Row): boolean {
  const [dayA, dayB] = [String(a.gewaehrleistung_ends_on), String(b.gewaehrleistung_ends_on)]
  return dayA === dayB ? String(a.id) < String(b.id) : dayA < dayB
}

/**
 * True when a later block still brings the waiting row. The next cursor `later.<keyset>` lies inside the waiting
 * segment: then only rows behind the last loaded waiting one follow. A cursor of the first segment, or the bare
 * `later.`, is still in front of every waiting row.
 */
function servedLater(row: Row, meta: unknown, waiting: Row[]): boolean {
  if (!isRecord(meta) || !meta.hasNextPage) return false
  const cursor = String(meta.nextCursor ?? '')
  if (!cursor.startsWith('later.') || cursor === 'later.') return true
  const last = waiting.at(-1)
  return last !== undefined && servedBefore(last, row)
}

/** Puts the row in front of the first waiting row that is served after it, else behind all loaded rows. */
function insertWaiting(pages: Row[], row: Row): Row[] {
  const follows = (other: Row) => waitsForDay(other) && servedBefore(row, other)
  const found = pages.findIndex((page) => (page.data as Row[]).some(follows))
  const target = found === -1 ? pages.length - 1 : found
  return pages.map((page, index) => {
    if (index !== target) return page
    const data = page.data as Row[]
    const at = data.findIndex(follows)
    const end = at === -1 ? data.length : at
    return { ...page, data: [...data.slice(0, end), row, ...data.slice(end)] }
  })
}

function loadedRows(cache: unknown): Row[] {
  if (!isRecord(cache) || !Array.isArray(cache.pages)) return []
  return (cache.pages as Row[]).flatMap((page) => (page.data as Row[]) ?? [])
}

/**
 * Moves a row that now waits for its day to its place among the waiting rows. It is only taken out when a later block
 * still brings it: the list does not refetch, so any other removal would lose the case until a reload. `before` holds
 * the rows as loaded from the server: a row that already waited then is never behind the next cursor.
 */
function sinkRow(cache: unknown, before: unknown, id: string): unknown {
  if (!isRecord(cache) || !Array.isArray(cache.pages)) return cache
  const row = loadedRows(cache).find((candidate) => candidate.id === id)
  if (!row) return cache
  const without = removeRow(cache, id) as { pages: Row[] }
  const meta = without.pages.at(-1)?.meta
  if (servedLater(row, meta, loadedRows(before).filter(waitsForDay))) return without
  return { ...without, pages: insertWaiting(without.pages, row) }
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
    if (!standIncludesEntry(stand, entry.status, entry.follow_up_on)) {
      queryClient.setQueryData(key, removeRow(cache, saleId))
      continue
    }
    const patched = patchRecordInCache(cache, saleId, { follow_up: entry, stand: entry.status } satisfies Row)
    queryClient.setQueryData(key, sinksInList(key, entry.follow_up_on) ? sinkRow(patched, cache, saleId) : patched)
  }
}
