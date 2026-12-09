import { useMemo, useState } from 'react'
import { formatInvoiceNumber } from '@/lib/format'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { invoiceKeys, isInvoiceCursorSort, isKnownInvoiceCursorSort, useInvoiceCursorList, useInvoices } from './sales'
import { scopedOffsetTableProps, useOffsetScopeGate } from './offset-scope-gate'
import type { Invoice } from './types'
import { parseStatusFilterValues } from '@/components/data-table/data-table-status-filter-chips'

/** Status values the invoice list API filters on; `OPEN` (issued or finalized, balance > 0) and `OVERDUE` (open, due date passed) are derived. */
const INVOICE_LIST_STATUS_FILTERS = new Set(['DRAFT', 'FINALIZED', 'ISSUED', 'PAID', 'CANCELLED', 'OPEN', 'OVERDUE'])
const OVERDUE_BASE_STATUSES = new Set(['FINALIZED', 'ISSUED'])

/** Splits the `filter_status` URL value into supported values (applied, shown as chips) and unknown ones. */
export function splitInvoiceStatusFilter(filters: { field: string; value: string }[]) {
  const values = parseStatusFilterValues(filters.find((filter) => filter.field === 'status')?.value)
  const known = values.filter((value) => INVOICE_LIST_STATUS_FILTERS.has(value))
  return {
    known,
    unknown: values.filter((value) => !INVOICE_LIST_STATUS_FILTERS.has(value)),
    /** Value for the chips: only supported statuses. */
    chipValue: known.join(',') || undefined,
    single: known.length === 1 ? known[0] : undefined,
  }
}

/** Same cut-off as the API: due today is not overdue yet. */
function startOfUtcDay(timestamp: number) {
  return new Date(timestamp).setUTCHours(0, 0, 0, 0)
}

function matchesStatus(invoice: Invoice, statuses: string[], now: number) {
  if (statuses.includes(invoice.status)) return true
  if (!OVERDUE_BASE_STATUSES.has(invoice.status) || !(Number(invoice.outstanding_amount) > 0)) return false
  return statuses.includes('OPEN') || (statuses.includes('OVERDUE') && new Date(invoice.due_date).getTime() < now)
}

export function formatInvoiceCustomerName(invoice: Invoice) {
  const customer = invoice.customer
  if (customer.type === 'COMPANY' && customer.company_name) return customer.company_name
  return `${customer.first_name} ${customer.last_name}`.trim()
}

function matchesSearch(invoice: Invoice, search: string) {
  return [formatInvoiceNumber(invoice), formatInvoiceCustomerName(invoice), invoice.status].join(' ').toLowerCase().includes(search)
}

function sortValue(invoice: Invoice, field: string) {
  if (field === 'customer') return formatInvoiceCustomerName(invoice)
  return String((invoice as unknown as Record<string, unknown>)[field] ?? '')
}

/**
 * The unpaged list for the sorts the cursor API does not approve: search, sort and paging happen in the browser.
 * It fetches every invoice in one request, so an offset latch needs no page-1 handoff: the table page is sliced here.
 */
function useUnpagedInvoiceList(queryParams: DataTableQueryParams, enabled: boolean, statuses: string[]) {
  const scope = useOffsetScopeGate([...invoiceKeys.all, 'unpaged'])
  const query = useInvoices({ enabled: enabled && scope.enabled, scopeDigest: scope.digest })
  const { search, sortField, sortDirection, page, pageSize } = queryParams
  const invoices = useMemo(() => (scope.hidden ? [] : (query.data ?? [])), [scope.hidden, query.data])
  const { dataUpdatedAt } = query
  // Read once per mount: the overdue cut-off of the browser filter does not need to move while the list is open.
  const [now] = useState(() => startOfUtcDay(Date.now()))
  return useMemo(() => {
    const needle = search?.trim().toLowerCase()
    let rows = needle ? invoices.filter((invoice) => matchesSearch(invoice, needle)) : [...invoices]
    if (statuses.length > 0) rows = rows.filter((invoice) => matchesStatus(invoice, statuses, now))
    if (sortField) {
      const direction = sortDirection === 'desc' ? -1 : 1
      rows = rows.sort((left, right) => sortValue(left, sortField).localeCompare(sortValue(right, sortField), undefined, { numeric: true }) * direction)
    }
    const start = (page - 1) * pageSize
    return {
      rows: rows.slice(start, start + pageSize),
      dataUpdatedAt,
      tableProps: scopedOffsetTableProps(query, scope, Math.max(1, Math.ceil(rows.length / pageSize))),
    }
  }, [dataUpdatedAt, invoices, now, query, scope, search, statuses, sortField, sortDirection, page, pageSize])
}

/**
 * Rows and `<DataTable>` props of the invoice list: the number and date sorts scroll without pages (cap 2,000 rows,
 * blocks of 50 with a unique-id tiebreaker, so the fiscal order stays stable). Customer, status and total keep the
 * unpaged list with pages. Only the query of the active mode runs.
 */
export function useInvoiceListState(queryParams: DataTableQueryParams) {
  const statuses = useMemo(() => splitInvoiceStatusFilter(queryParams.filters).known, [queryParams.filters])
  const listParams = {
    status: statuses.join(',') || undefined,
    search: queryParams.search?.trim() || undefined,
    sortField: queryParams.sortField === 'number' ? 'invoice_number' : queryParams.sortField,
    sortDirection: queryParams.sortDirection,
  }
  const sortEligible = isInvoiceCursorSort(queryParams.sortField)
  const allowOffsetLatch = isKnownInvoiceCursorSort(queryParams.sortField)
  const cursorList = useInvoiceCursorList(listParams, sortEligible, { allowOffsetLatch })
  const offsetLatched = allowOffsetLatch && cursorList.tableProps.scopeOffsetLatch === true
  const infiniteMode = sortEligible && !offsetLatched
  const unpaged = useUnpagedInvoiceList(queryParams, !infiniteMode, statuses)
  if (infiniteMode) {
    return { rows: cursorList.rows, dataUpdatedAt: cursorList.dataUpdatedAt, tableProps: cursorList.tableProps }
  }
  return unpaged
}
