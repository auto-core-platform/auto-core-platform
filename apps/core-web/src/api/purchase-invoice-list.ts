import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { useCursorList, type CursorListQueryParams } from './cursor-list'
import { resolveListSearch } from './data-table-query'
import { useOffsetLatchPage } from './cursor-recovery'
import { scopedOffsetTableProps, useOffsetScopeGate } from './offset-scope-gate'
import { purchaseInvoiceDueFilter, purchaseInvoiceStatusFilter, purchaseInvoiceVendorFilter } from './purchase-invoice-filters'
import type { PurchaseInvoiceDueFilter } from './purchase-invoice-filters'
import type { PurchaseInvoice, PurchaseInvoiceStatus } from './types'
import { purchaseInvoiceKeys, usePurchaseInvoices } from './usePurchaseInvoices'

/** Cursor sorts of the incoming bill list (ADR-0035 §3): scalar columns of the row. Status and total stay offset. */
const CURSOR_SORT_FIELDS = new Set(['due_date', 'invoice_date', 'vendor_invoice_number'])

const NO_BILLS: PurchaseInvoice[] = []

/** Cursor mode is only the default order or a scalar column sort; any other sort keeps offset pages. */
export function isPurchaseInvoiceCursorEligible(query: DataTableQueryParams): boolean {
  return query.sortField === undefined || CURSOR_SORT_FIELDS.has(query.sortField)
}

function purchaseInvoiceFilters(query: DataTableQueryParams): {
  search?: string
  status?: PurchaseInvoiceStatus
  vendorId?: string
  due?: PurchaseInvoiceDueFilter
} {
  const search = resolveListSearch(query, ['vendor_invoice_number'])?.trim()
  return {
    ...(search ? { search } : {}),
    ...(purchaseInvoiceStatusFilter(query) ? { status: purchaseInvoiceStatusFilter(query) } : {}),
    ...(purchaseInvoiceVendorFilter(query) ? { vendorId: purchaseInvoiceVendorFilter(query) } : {}),
    ...(purchaseInvoiceDueFilter(query) ? { due: purchaseInvoiceDueFilter(query) } : {}),
  }
}

function purchaseInvoiceEpisodeKey(query: DataTableQueryParams) {
  return JSON.stringify({
    search: purchaseInvoiceFilters(query).search ?? '',
    status: purchaseInvoiceFilters(query).status ?? '',
    vendorId: purchaseInvoiceFilters(query).vendorId ?? '',
    due: purchaseInvoiceFilters(query).due ?? '',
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

/**
 * Rows and `<DataTable>` props of the incoming bill list. No sort, due date, issue date or bill number scrolls
 * without pages (blocks of 50, cap 2,000, "1.000+" only when the count is capped); vendor, status and total
 * sorts keep offset pages. Only the active mode requests.
 */
export function usePurchaseInvoiceListState(query: DataTableQueryParams) {
  const sortEligible = isPurchaseInvoiceCursorEligible(query)
  const cursorList = usePurchaseInvoiceCursorList(query, sortEligible)
  const offsetLatched = cursorList.tableProps.scopeOffsetLatch === true
  const infiniteMode = sortEligible && !offsetLatched
  const episodeKey = purchaseInvoiceEpisodeKey(query)
  const offset = useOffsetLatchPage(episodeKey, offsetLatched, query.page)
  const scope = useOffsetScopeGate(purchaseInvoiceKeys.lists())
  const offsetList = usePurchaseInvoices(
    { page: offset.page, pageSize: query.pageSize, ...purchaseInvoiceFilters(query) },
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
    tableProps: {
      ...scopedOffsetTableProps(offsetList, scope, pageCount),
      isFetching: offsetList.isFetching,
      isPlaceholderData: offsetList.isPlaceholderData,
      hasUsableData: data !== undefined,
    },
  }
}
