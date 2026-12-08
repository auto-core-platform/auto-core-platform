import { useQuery } from '@tanstack/react-query'
import { useScopeContextDigest } from '@/auth/use-scope-context-digest'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { useCursorList, type CappedListCount, type CursorListQueryParams } from './cursor-list'
import { creditNoteStatusFilter } from './credit-note-status-filter'
import { fetchCursorListCount } from './cursor-list-fetch'
import { useOffsetLatchPage } from './cursor-recovery'
import { scopedOffsetTableProps, useOffsetScopeGate } from './offset-scope-gate'
import { creditNoteKeys, useCreditNotes, type CreditNoteResponseDto } from './useCreditNotes'

/** Cursor sorts of the credit note list (ADR-0035 §3). The document date is the only column that maps to one. */
const CURSOR_SORT_FIELDS = new Set(['date'])

const NO_NOTES: CreditNoteResponseDto[] = []

/** Cursor mode is only the default order or the date sort; any other sort keeps offset pages. */
export function isCreditNoteCursorEligible(query: DataTableQueryParams): boolean {
  return query.sortField === undefined || CURSOR_SORT_FIELDS.has(query.sortField)
}

function creditNoteFilters(query: DataTableQueryParams): CursorListQueryParams {
  return { search: query.search?.trim() || undefined, status: creditNoteStatusFilter(query) }
}

function creditNoteEpisodeKey(query: DataTableQueryParams) {
  return JSON.stringify({
    search: creditNoteFilters(query).search ?? '',
    status: creditNoteFilters(query).status ?? '',
    sortField: query.sortField ?? '',
    sortDirection: query.sortDirection ?? '',
  })
}

function useCreditNoteCursorList(query: DataTableQueryParams, enabled: boolean) {
  const filters = creditNoteFilters(query)
  const params: CursorListQueryParams = {
    ...filters,
    sortField: query.sortField,
    sortDirection: query.sortDirection,
  }
  return useCursorList<CreditNoteResponseDto>({
    enabled,
    path: '/api/credit-notes',
    countPath: '/api/credit-notes/capped-count',
    semanticEpisodeKey: creditNoteEpisodeKey(query),
    listKey: creditNoteKeys.cursorList(params),
    countKey: creditNoteKeys.cappedCount(filters),
    params,
    countParams: filters,
  })
}

/**
 * Rows and `<DataTable>` props of the credit note list. No sort or the date sort scrolls without pages
 * (blocks of 50, cap 2,000, "1.000+" only when the count is capped); any other sort keeps offset pages.
 * Only the active mode requests.
 */
export function useCreditNoteListState(query: DataTableQueryParams) {
  const sortEligible = isCreditNoteCursorEligible(query)
  const cursorList = useCreditNoteCursorList(query, sortEligible)
  const offsetLatched = cursorList.tableProps.scopeOffsetLatch === true
  const infiniteMode = sortEligible && !offsetLatched
  const episodeKey = creditNoteEpisodeKey(query)
  const offset = useOffsetLatchPage(episodeKey, offsetLatched, query.page)
  const scope = useOffsetScopeGate(creditNoteKeys.lists())
  const offsetList = useCreditNotes(
    { page: offset.page, limit: query.pageSize, search: query.search, status: creditNoteStatusFilter(query) },
    {
      enabled: !infiniteMode && scope.enabled,
      offsetEpisodeKey: episodeKey,
      fresh: offset.handoffPending,
      scopeDigest: scope.digest,
    },
  )
  if (infiniteMode) {
    return { notes: cursorList.rows, tableProps: cursorList.tableProps }
  }
  const pageCount = offsetList.data?.meta.pageCount ?? 1
  return {
    notes: scope.hidden ? NO_NOTES : (offsetList.data?.data ?? NO_NOTES),
    tableProps: {
      ...scopedOffsetTableProps(offsetList, scope, pageCount),
      isFetching: offsetList.isFetching,
      isPlaceholderData: offsetList.isPlaceholderData,
      hasUsableData: offsetList.data !== undefined,
    },
  }
}

/**
 * Number of open drafts for the status chip. Same scope-bound capped count as the list (tenant and site), so the
 * number and the filtered list agree; an unavailable count shows no number.
 */
export function useCreditNoteDraftCount(): number | undefined {
  const digest = useScopeContextDigest()
  const filters: CursorListQueryParams = { status: 'DRAFT' }
  const count = useQuery({
    queryKey: [...creditNoteKeys.cappedCount(filters), 'draft-chip', digest],
    enabled: digest !== undefined,
    queryFn: ({ signal }) =>
      fetchCursorListCount<CappedListCount>('/api/credit-notes/capped-count?status=DRAFT', signal, {
        expectedScopeDigest: digest,
      }),
  })
  return count.data?.count
}
