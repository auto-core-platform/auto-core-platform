import type {
  ColumnFiltersState,
  OnChangeFn,
  PaginationState,
  SortingState,
} from '@tanstack/react-table'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import type { QueryKey } from '@tanstack/react-query'
import type { MutableRefObject, ReactNode } from 'react'

import type { SearchResultType } from '@/api/search'
import type { DashboardWidgetTableSource } from '@/features/dashboard-widgets/types'
import type { DataTableEmptyState } from './data-table-states'
import type { DataTableRowBehaviour } from './data-table-row-behaviour'

export const DEFAULT_DATA_TABLE_PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const

/**
 * Optional infinite mode (ADR-0035). `data` is the flattened rows of the consumer's `useInfiniteQuery` (spread
 * `infiniteListQueryOptions` into it); the table virtualizes them, loads ahead and owns restart and refresh.
 */
export type DataTableInfiniteProps = {
  /** Key of that query. A different key (search, filter or sort changed) restarts the list at page one. */
  queryKey: QueryKey
  hasNextPage: boolean
  isFetchingNextPage: boolean
  isFetchNextPageError: boolean
  fetchNextPage: () => unknown
  /** From the separate capped count query; leave out while unknown. */
  totalCount?: { count: number; isCapped: boolean }
  /** The count request failed: the rows stay usable, the table offers "Anzahl nicht verfügbar" with a retry. */
  isCountError?: boolean
  retryCount?: () => void
}

/** Loads every row of a server-paged list for the CSV export, at most `cap` rows. `capped` is true when more matches exist. */
export type DataTableExportAll<TData extends object> = (cap: number) => Promise<{ rows: TData[]; capped: boolean }>

/** Handed to `bulkActions` so an action that finished can drop the selection it worked on, or keep only what is left to do. */
export type DataTableBulkControls = { clearSelection: () => void; selectOnly: (ids: string[]) => void }

export type DataTableCoreProps<TData extends object> = {
  columns: ColumnDef<TData>[]
  data: TData[]
  pageCount?: number
  /** Matches of an offset list, shown above the rows (infinite lists bring their own count). */
  resultCount?: number
  isLoading?: boolean
  isFetching?: boolean
  isPlaceholderData?: boolean
  isError?: boolean
  onRetry?: () => void
  /** Offset list held by the scope client: "Liste aktualisieren" (infinite lists bring their own). */
  onScopeRefresh?: () => Promise<void>
  bypassSkeleton?: boolean
  hasUsableData?: boolean
  fetchErrorMessage?: string
  presentationLatencyRef?: MutableRefObject<number | null>
  saveViewTitle?: string
  dashboardSource?: DashboardWidgetTableSource
  columnFilters: ColumnFiltersState
  setColumnFilters: OnChangeFn<ColumnFiltersState>
  globalFilter?: string
  setGlobalFilter?: OnChangeFn<string>
  sorting: SortingState
  setSorting: OnChangeFn<SortingState>
  pagination: PaginationState
  setPagination: OnChangeFn<PaginationState>
  searchColumn?: string
  /** No toolbar search: for lists whose server has no search parameter. */
  hideSearch?: boolean
  searchPlaceholder?: string
  emptyStateMessage?: string
  emptyState?: DataTableEmptyState
  /** Entity of the list: an empty search result then offers similar records ("Meinten Sie …"). */
  suggestionType?: SearchResultType
  /** A suggestion searches this list for its title instead of opening the record (e.g. a customer on a document list). */
  suggestionsApplySearch?: boolean
  bulkActions?: (selectedRows: TData[], controls: DataTableBulkControls) => ReactNode
  rowBehaviour?: DataTableRowBehaviour<TData>
  pageSizeOptions?: readonly number[]
  infinite?: DataTableInfiniteProps
  enableCsvExport?: boolean
  csvFileName?: string
  enableMobileCsvExport?: boolean
  /** Width in px below which rows render as cards instead of a table (default 768, the phone breakpoint). */
  listBelowWidth?: number
  /** Offset lists with several pages: CSV export of all matches (up to the row cap) instead of the current page. */
  exportAllRows?: DataTableExportAll<TData>
  toolbarFilters?: React.ReactNode
  /** Marks of active filters; with `actionsInMenu` they stay outside the sideways-scrolling row of the phone. */
  toolbarMarks?: React.ReactNode
  /** Saved views, dashboard, export and columns go into one "…" menu next to the search. */
  actionsInMenu?: boolean
}
