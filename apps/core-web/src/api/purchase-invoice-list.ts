import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { useCursorList, type CursorListQueryParams } from './cursor-list'
import { resolveListSearch } from './data-table-query'
import { useOffsetLatchPage } from './cursor-recovery'
import { readScopedOffset, scopedOffsetTableProps, useOffsetScopeGate } from './offset-scope-gate'
import { purchaseInvoiceDocumentFilter, purchaseInvoiceDueFilter, purchaseInvoiceHoldFilter, purchaseInvoiceStatusFilter, purchaseInvoiceVendorFilter } from './purchase-invoice-filters'
import type { PurchaseInvoiceDocumentFilter, PurchaseInvoiceDueFilter } from './purchase-invoice-filters'
import type { PurchaseInvoice, PurchaseInvoiceStatus } from './types'
import { fetchPurchaseInvoicesPage, purchaseInvoiceKeys, usePurchaseInvoices, type PurchaseInvoicesParams } from './usePurchaseInvoices'
import { MAX_LIST_PAGE_SIZE } from '@/lib/list-page-size'

/** Cursor sorts of the incoming bill list (ADR-0035 §3): scalar columns of the row. Status and total stay offset. */
const CURSOR_SORT_FIELDS = new Set(['due_date', 'invoice_date', 'vendor_invoice_number'])

/** Table column id to the offset list's `sortBy`; a dotted accessor key becomes a column id with `_`. */
const OFFSET_SORT_FIELDS = new Map([
  ['vendor_invoice_number', 'vendor_invoice_number'],
  ['vendor_name', 'vendor.name'],
  ['invoice_date', 'invoice_date'],
  ['due_date', 'due_date'],
  ['total_amount', 'total_amount'],
  ['skonto_deadline', 'skonto_deadline'],
  ['status', 'status'],
])

const NO_BILLS: PurchaseInvoice[] = []

/**
 * Cursor mode is only the default order or a scalar column sort; any other sort keeps offset pages, and so does
 * the date order of "pay this week" (next pay date, AUT-2768).
 */
export function isPurchaseInvoiceCursorEligible(query: DataTableQueryParams): boolean {
  const byDate = query.sortField === undefined || query.sortField === 'due_date'
  if (byDate && purchaseInvoiceDueFilter(query) === 'pay_week') return false
  return query.sortField === undefined || CURSOR_SORT_FIELDS.has(query.sortField)
}

/** An unknown sort from a hand-edited URL is left out, so the list keeps the default order instead of failing. */
function purchaseInvoiceOffsetSort(query: DataTableQueryParams): { sortBy?: string; order?: 'asc' | 'desc' } {
  const sortBy = OFFSET_SORT_FIELDS.get(query.sortField ?? '')
  return sortBy ? { sortBy, order: query.sortDirection } : {}
}

function purchaseInvoiceFilters(query: DataTableQueryParams): {
  search?: string
  status?: PurchaseInvoiceStatus
  vendorId?: string
  due?: PurchaseInvoiceDueFilter
  document?: PurchaseInvoiceDocumentFilter
  hold?: 'active'
} {
  const search = resolveListSearch(query, ['vendor_invoice_number'])?.trim()
  return {
    ...(search ? { search } : {}),
    ...(purchaseInvoiceStatusFilter(query) ? { status: purchaseInvoiceStatusFilter(query) } : {}),
    ...(purchaseInvoiceVendorFilter(query) ? { vendorId: purchaseInvoiceVendorFilter(query) } : {}),
    ...(purchaseInvoiceDueFilter(query) ? { due: purchaseInvoiceDueFilter(query) } : {}),
    ...(purchaseInvoiceDocumentFilter(query) ? { document: purchaseInvoiceDocumentFilter(query) } : {}),
    ...(purchaseInvoiceHoldFilter(query) ? { hold: purchaseInvoiceHoldFilter(query) } : {}),
  }
}

function purchaseInvoiceEpisodeKey(query: DataTableQueryParams) {
  return JSON.stringify({
    search: purchaseInvoiceFilters(query).search ?? '',
    status: purchaseInvoiceFilters(query).status ?? '',
    vendorId: purchaseInvoiceFilters(query).vendorId ?? '',
    due: purchaseInvoiceFilters(query).due ?? '',
    document: purchaseInvoiceFilters(query).document ?? '',
    hold: purchaseInvoiceFilters(query).hold ?? '',
    sortField: query.sortField ?? '',
    sortDirection: query.sortDirection ?? '',
  })
}

function usePurchaseInvoiceCursorList(query: DataTableQueryParams, enabled: boolean) {
  const filters = purchaseInvoiceFilters(query)
  const params: CursorListQueryParams = {
    ...filters,
    sortField: query.sortField,
    sortDirection: query.sortDirection,
  }
  return useCursorList<PurchaseInvoice>({
    enabled,
    path: '/api/purchase-invoices',
    countPath: '/api/purchase-invoices/capped-count',
    semanticEpisodeKey: purchaseInvoiceEpisodeKey(query),
    listKey: purchaseInvoiceKeys.cursorList(params),
    countKey: purchaseInvoiceKeys.cappedCount(filters),
    params,
    countParams: filters,
  })
}

/** Every bill of the filtered and sorted offset list, page by page with the API maximum, cut at `cap` rows. */
async function fetchAllPurchaseInvoices(
  params: PurchaseInvoicesParams,
  { cap, scopeDigest }: { cap: number; scopeDigest?: string },
): Promise<{ rows: PurchaseInvoice[]; capped: boolean }> {
  const rows: PurchaseInvoice[] = []
  let page = 1
  let meta: { total: number; pageCount: number }
  do {
    const result = await readScopedOffset(scopeDigest, () => fetchPurchaseInvoicesPage({ ...params, page, pageSize: MAX_LIST_PAGE_SIZE }))
    rows.push(...result.data)
    meta = result.meta
    page += 1
  } while (page <= meta.pageCount && rows.length < cap)
  return { rows: rows.slice(0, cap), capped: meta.total > cap }
}

/**
 * Rows and `<DataTable>` props of the incoming bill list. No sort, due date, issue date or bill number scrolls
 * without pages (blocks of 50, cap 2,000, "1.000+" only when the count is capped); vendor, status, total and
 * Skonto deadline sorts keep offset pages. Only the active mode requests.
 */
export function usePurchaseInvoiceListState(query: DataTableQueryParams) {
  const sortEligible = isPurchaseInvoiceCursorEligible(query)
  const cursorList = usePurchaseInvoiceCursorList(query, sortEligible)
  const offsetLatched = cursorList.tableProps.scopeOffsetLatch === true
  const infiniteMode = sortEligible && !offsetLatched
  const episodeKey = purchaseInvoiceEpisodeKey(query)
  const offset = useOffsetLatchPage(episodeKey, offsetLatched, query.page)
  const scope = useOffsetScopeGate(purchaseInvoiceKeys.lists())
  const offsetParams = { ...purchaseInvoiceFilters(query), ...purchaseInvoiceOffsetSort(query) }
  const offsetList = usePurchaseInvoices(
    { page: offset.page, pageSize: query.pageSize, ...offsetParams },
    {
      enabled: !infiniteMode && scope.enabled,
      offsetEpisodeKey: episodeKey,
      fresh: offset.handoffPending,
      scopeDigest: scope.digest,
    },
  )
  if (infiniteMode) {
    return { bills: cursorList.rows, tableProps: cursorList.tableProps }
  }
  const data = offsetList.data
  const pageCount = data?.meta.pageCount ?? 1
  return {
    bills: scope.hidden ? NO_BILLS : (data?.data ?? NO_BILLS),
    // Without this the CSV button of an offset-sorted list only holds the shown page.
    exportAllRows: scope.hidden ? undefined : (cap: number) => fetchAllPurchaseInvoices(offsetParams, { cap, scopeDigest: scope.digest }),
    tableProps: {
      ...scopedOffsetTableProps(offsetList, scope, pageCount),
      isFetching: offsetList.isFetching,
      isPlaceholderData: offsetList.isPlaceholderData,
      hasUsableData: data !== undefined,
    },
  }
}
