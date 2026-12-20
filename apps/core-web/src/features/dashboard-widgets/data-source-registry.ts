import { viennaToday } from '@/lib/remaining-days'
import { normalizeWidgetRows } from '@/features/dashboard-widgets/widget-row-normalizers'
import { withPurchaseOrderApiStatus } from '@/api/purchase-order-status-filter'
import { buildDataTableUrl } from '@/api/data-table-query'
import { fetchWithAuth } from '@/api/client'
import { fetchCursorPageWithCount } from '@/api/cursor-list'
import {
  activeWorkshopOrderQuickFilter,
  resolveWorkshopOrderDays,
  resolveWorkshopOrderQuickFilter,
  WORKSHOP_ORDER_EXACT_FILTER_MAP,
} from '@/api/workshop-order-filters'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { applyClientFiltersAndSort, parseDataTableQueryParams } from '@/features/dashboard-widgets/utils'
import { parseVehicleKind } from '@/lib/vehicle-kind'
import { MAX_LIST_PAGE_SIZE, MAX_VEHICLE_LIST_PAGE_SIZE } from '@/lib/list-page-size'

type WidgetSourceDefinition = {
  key: string
  pathPrefix: string
  buildApiUrl: (queryParams: DataTableQueryParams, searchParams: URLSearchParams, today: string) => string
  /** False when the API request carries no search term, so the widget's search is applied on the client only. */
  searchSentToApi?: false
  /** `filter_*` fields the API applies exactly: they are not applied again on the client, so the server total stays exact. */
  serverFilterFields?: readonly string[]
  /** The href a widget stores for the list URL the user is on; a list default the widget would not know becomes explicit. */
  widgetHref?: (href: string) => string
  /**
   * Cursor-mode source behind the scope-context header (ADR-0038): the rows are one cursor page, the total comes from
   * this capped-count path, which takes the same `status` and `search` as the list request.
   */
  cappedCountPath?: string
}

/**
 * Widgets saved before the list had quick filters, and the default donut, use a bare `/workshop/orders` for "all
 * orders": only an explicit `filter_status` applies a quick filter to a widget.
 */
function withWidgetQuickFilter(queryParams: DataTableQueryParams): DataTableQueryParams {
  return queryParams.filters.some((filter) => filter.field === 'status')
    ? resolveWorkshopOrderQuickFilter(queryParams)
    : queryParams
}

/** The list shows open orders by default, so a widget saved from it must say so. */
function explicitWorkshopOrderHref(href: string): string {
  const url = new URL(href, 'http://localhost')
  const filters = parseDataTableQueryParams(url.searchParams).filters
  if (activeWorkshopOrderQuickFilter(filters) !== 'open' || filters.some((filter) => filter.field === 'status')) return href
  url.searchParams.set('filter_status', 'open')
  return `${url.pathname}${url.search}`
}

/** The href to store for a widget created from the list the user is looking at. */
export function widgetHrefForList(sourceKey: string, href: string): string {
  return widgetSourceDefinitions.find((source) => source.key === sourceKey)?.widgetHref?.(href) ?? href
}

/** The `status` filter and the search of the widget href, as the invoice list APIs take them. */
function setStatusAndSearch(params: URLSearchParams, queryParams: DataTableQueryParams) {
  const status = queryParams.filters.find((filter) => filter.field === 'status')?.value
  if (status) params.set('status', status)
  if (queryParams.search) params.set('search', queryParams.search)
}

const widgetSourceDefinitions: WidgetSourceDefinition[] = [
  {
    key: 'workshop-orders',
    pathPrefix: '/workshop/orders',
    widgetHref: explicitWorkshopOrderHref,
    // `status` is the quick filter / order status of the list; the API applies it, the client never matches it on a row.
    serverFilterFields: [...Object.keys(WORKSHOP_ORDER_EXACT_FILTER_MAP), 'status'],
    buildApiUrl: (queryParams, _searchParams, today) =>
      buildDataTableUrl('/api/workshop/orders', resolveWorkshopOrderDays(withWidgetQuickFilter(queryParams), today), {
        exactFilterMap: WORKSHOP_ORDER_EXACT_FILTER_MAP,
        searchFallbackFilterFields: [
          'order_number',
          'id',
          'customer.first_name',
          'customer.last_name',
          'vehicle.make',
          'vehicle.model',
          'vehicle.plate',
        ],
      }),
  },
  {
    key: 'purchase-bills',
    pathPrefix: '/purchase-bills',
    buildApiUrl: (queryParams) => {
      const params = new URLSearchParams()
      params.set('page', '1')
      params.set('pageSize', String(MAX_LIST_PAGE_SIZE))
      if (queryParams.sortField) params.set('sortBy', queryParams.sortField)
      if (queryParams.sortDirection) params.set('order', queryParams.sortDirection)
      setStatusAndSearch(params, queryParams)
      return `/api/purchase-invoices?${params.toString()}`
    },
  },
  {
    key: 'invoices',
    pathPrefix: '/sales/invoices',
    // `status` (incl. the derived OPEN and OVERDUE) is applied by the API, never again on a row.
    serverFilterFields: ['status'],
    cappedCountPath: '/api/sales/invoices/capped-count',
    buildApiUrl: (queryParams) => {
      const params = new URLSearchParams({ pagination: 'cursor', limit: '25' })
      setStatusAndSearch(params, queryParams)
      return `/api/sales/invoices?${params.toString()}`
    },
  },
  {
    key: 'purchase-orders',
    pathPrefix: '/purchase-orders',
    // The status chips (OPEN, ALL, none) map to an API status; the API applies it, the client never matches it on the row.
    serverFilterFields: ['status'],
    buildApiUrl: (queryParams) =>
      buildDataTableUrl('/api/purchase-orders', withPurchaseOrderApiStatus(queryParams), {
        exactFilterMap: { status: 'status' },
        searchFallbackFilterFields: ['order_number', 'vendor.name'],
      }),
  },
  {
    key: 'sales-orders',
    pathPrefix: '/sales-orders',
    buildApiUrl: (queryParams) =>
      buildDataTableUrl('/api/sales-orders', queryParams, {
        searchFallbackFilterFields: ['order_number', 'customer.last_name', 'customer.company_name'],
      }),
  },
  {
    key: 'inventory',
    pathPrefix: '/inventory',
    buildApiUrl: (queryParams) => {
      const params = new URLSearchParams()
      params.set('page', '1')
      params.set('pageSize', String(MAX_LIST_PAGE_SIZE))
      const nameFilter = queryParams.filters.find((filter) => filter.field === 'name')?.value
      const effectiveSearch = queryParams.search ?? nameFilter
      if (effectiveSearch) params.set('search', effectiveSearch)
      const brandFilter = queryParams.filters.find((filter) => filter.field === 'brand')?.value
      if (brandFilter) params.set('brand', brandFilter)
      return `/api/inventory?${params.toString()}`
    },
  },
  {
    key: 'customers',
    pathPrefix: '/customers',
    buildApiUrl: (queryParams) => {
      const params = new URLSearchParams()
      params.set('page', '1')
      params.set('pageSize', String(MAX_LIST_PAGE_SIZE))
      if (queryParams.search) params.set('search', queryParams.search)
      if (queryParams.sortField) params.set('sortField', queryParams.sortField)
      if (queryParams.sortDirection) params.set('sortDirection', queryParams.sortDirection)
      const typeFilter = queryParams.filters.find((filter) => filter.field === 'type')?.value
      if (typeFilter) params.set('type', typeFilter)
      return `/api/customers?${params.toString()}`
    },
  },
  {
    key: 'vendors',
    pathPrefix: '/vendors',
    buildApiUrl: (queryParams) =>
      buildDataTableUrl('/api/vendors', queryParams, {
        searchFallbackFilterFields: ['name'],
      }),
  },
  {
    key: 'pickerl-due',
    pathPrefix: '/vehicles/pickerl-due',
    searchSentToApi: false,
    buildApiUrl: (queryParams) => {
      const params = new URLSearchParams()
      params.set('page', '1')
      params.set('pageSize', String(MAX_VEHICLE_LIST_PAGE_SIZE))
      const windowFilter = queryParams.filters.find((filter) => filter.field === 'window')?.value
      if (windowFilter === '30' || windowFilter === '60' || windowFilter === '90') params.set('window', windowFilter)
      const statusFilter = queryParams.filters.find((filter) => filter.field === 'status')?.value
      if (statusFilter) params.set('status', statusFilter)
      // Same list as the page: vehicles without Pickerl data only show with the status "Unbekannt".
      else params.set('exclude_unknown', 'true')
      return `/api/vehicles/pickerl-due?${params.toString()}`
    },
  },
  {
    key: 'gewaehrleistung-due',
    pathPrefix: '/vehicles/gewaehrleistung-due',
    searchSentToApi: false,
    // Same list as the page: window from `?days=` (30 by default, 60, 90) and the page's default stand "Aktiv".
    buildApiUrl: (_queryParams, searchParams) => {
      const days = searchParams.get('days')
      const window = days === '60' || days === '90' ? days : '30'
      return `/api/vehicle-stock/gewaehrleistung-due?${new URLSearchParams({ endsWithinDays: window, followUpStand: 'ACTIVE' })}`
    },
  },
  {
    key: 'vehicles',
    pathPrefix: '/vehicles',
    // The list's `kind` (AUT-1758): a widget made from "Bestand" must not show customer vehicles. Links without
    // `kind` follow the list default (customer vehicles).
    buildApiUrl: (queryParams, searchParams) =>
      buildDataTableUrl('/api/vehicles', queryParams, {
        searchFallbackFilterFields: ['make', 'model', 'vin', 'plate'],
        maxPageSize: MAX_VEHICLE_LIST_PAGE_SIZE,
        extraParams: { vehicleKind: parseVehicleKind(searchParams.get('kind')) },
      }),
  },
]

function extractRows(payload: unknown): unknown[] {
  if (Array.isArray(payload)) {
    return payload
  }
  if (payload && typeof payload === 'object' && Array.isArray((payload as { data?: unknown[] }).data)) {
    return (payload as { data: unknown[] }).data
  }
  return []
}

/** The total the API reports for the query (`meta.total`), which can exceed the one page of rows fetched. */
function extractTotal(payload: unknown, rowCount: number): number {
  const total = (payload as { meta?: { total?: unknown } } | null)?.meta?.total
  return typeof total === 'number' && Number.isFinite(total) ? Math.max(total, rowCount) : rowCount
}

/** What one widget request returns: the fetched page of rows and the total number of matches on the server. */
export type WidgetRowsResult = { rows: unknown[]; total: number }

export function resolveWidgetSourceByPath(pathname: string): WidgetSourceDefinition | null {
  return widgetSourceDefinitions.find((source) => pathname.startsWith(source.pathPrefix)) ?? null
}

export type WidgetRequest = {
  apiUrl: string
  /** Query params parsed from the widget href; they are applied on the client over the fetched rows. */
  queryParams: DataTableQueryParams
  /**
   * The client narrows the fetched rows by something the server total does not reflect: any `filter_*` value (the API
   * may not apply it, or only as a looser search term) or a search the API request does not carry.
   */
  hasClientOnlyFilters: boolean
  /** The source is read under the scope context (ADR-0038): fetch only once it is ready, keyed by its digest. */
  scoped: boolean
}

/** The API request behind a widget href, or null when no widget source serves the href. */
/** `today` is the site day (`YYYY-MM-DD`) that "today" / "tomorrow" in the href resolve against. */
export function resolveWidgetRequest(href: string, today: string = viennaToday()): WidgetRequest | null {
  const url = new URL(href, 'http://localhost')
  const source = resolveWidgetSourceByPath(url.pathname)
  if (!source) return null

  const queryParams = parseDataTableQueryParams(url.searchParams)
  const queryForDashboard: DataTableQueryParams = {
    ...queryParams,
    page: 1,
    pageSize: MAX_LIST_PAGE_SIZE,
  }

  // Fields the API applies exactly are dropped from the client filters, so rows are not narrowed twice.
  const clientFilters = queryParams.filters.filter((filter) => !source.serverFilterFields?.includes(filter.field))

  const hasClientOnlySearch = Boolean(queryParams.search?.trim()) && source.searchSentToApi === false
  return {
    apiUrl: source.buildApiUrl(queryForDashboard, url.searchParams, today),
    scoped: source.cappedCountPath !== undefined,
    queryParams: { ...queryParams, filters: clientFilters },
    hasClientOnlyFilters: clientFilters.length > 0 || hasClientOnlySearch,
  }
}

/** One cursor page and the capped count of the same filter, both read under the active scope context. */
async function fetchScopedWidgetRows(apiUrl: string, countPath: string, signal: AbortSignal, scopeDigest?: string): Promise<WidgetRowsResult> {
  const { searchParams } = new URL(apiUrl, 'http://localhost')
  const countParams = new URLSearchParams()
  for (const key of ['status', 'search']) {
    const value = searchParams.get(key)
    if (value) countParams.set(key, value)
  }
  const { rows, count } = await fetchCursorPageWithCount<unknown>(apiUrl, `${countPath}?${countParams.toString()}`, signal, scopeDigest)
  return { rows, total: Math.max(count, rows.length) }
}

/** Rows of one API URL, unfiltered: widgets with different client-side filters share them. */
export async function fetchWidgetRows(apiUrl: string, sourceKey: string, scope?: { signal: AbortSignal; digest?: string }): Promise<WidgetRowsResult> {
  const countPath = widgetSourceDefinitions.find((source) => source.key === sourceKey)?.cappedCountPath
  if (countPath) return fetchScopedWidgetRows(apiUrl, countPath, scope?.signal ?? new AbortController().signal, scope?.digest)
  // fetchWithAuth bounds the read and throws REQUEST_TIMEOUT: a timeout is a load failure (error state with retry), never "no data".
  const response = await fetchWithAuth(apiUrl)
  if (!response.ok) {
    throw new Error(`Failed to fetch widget data for ${sourceKey}`)
  }
  const payload = (await response.json()) as unknown
  const rows = normalizeWidgetRows(sourceKey, extractRows(payload))
  return { rows, total: extractTotal(payload, rows.length) }
}

export function filterWidgetRows(rows: unknown[], request: WidgetRequest | null): unknown[] {
  return request ? applyClientFiltersAndSort(rows, request.queryParams) : rows
}
