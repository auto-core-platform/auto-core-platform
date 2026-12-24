import { viennaToday } from '@/lib/remaining-days'
import type { StockTransfer } from '@/api/stock-transfers'
import { filterAndSortTransfers } from '@/pages/stock-transfers/stock-transfer-list-filters'
import { fetchWidgetAggregate, type WidgetAggregate } from '@/features/dashboard-widgets/widget-aggregate'
import { normalizeWidgetRows } from '@/features/dashboard-widgets/widget-row-normalizers'
import { withPurchaseOrderApiStatus } from '@/api/purchase-order-status-filter'
import { buildDataTableUrl, resolveListSearch } from '@/api/data-table-query'
import { fetchWithAuth } from '@/api/client'
import { fetchCursorPageWithCount } from '@/api/cursor-list'
import {
  resolveWorkshopOrderDays,
  resolveWorkshopOrderQuickFilter,
  upgradeDueTodayLink,
  WORKSHOP_ORDER_EXACT_FILTER_MAP,
  WORKSHOP_ORDER_STATUS_SCOPE_FIELDS,
} from '@/api/workshop-order-filters'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { applyClientFiltersAndSort, parseDataTableQueryParams } from '@/features/dashboard-widgets/utils'
import {
  purchaseInvoiceDueFilter,
  purchaseInvoiceStatusFilter,
  purchaseInvoiceVendorFilter,
} from '@/api/purchase-invoice-filters'
import { VENDOR_BRAND_FILTER_FIELD } from '@/api/vendor-list'
import { parseVehicleKind } from '@/lib/vehicle-kind'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { MAX_LIST_PAGE_SIZE, MAX_VEHICLE_LIST_PAGE_SIZE } from '@/lib/list-page-size'

type WidgetSourceDefinition = {
  key: string
  pathPrefix: string
  buildApiUrl: (queryParams: DataTableQueryParams, searchParams: URLSearchParams, today: string) => string
  /** False when the API request carries no search term, so the widget's search is applied on the client only. */
  searchSentToApi?: false
  /** `filter_*` fields the API applies exactly: they are not applied again on the client, so the server total stays exact. */
  serverFilterFields?: readonly string[]
  /**
   * Row fields the client matches a `filter_*` value against (substring). A `filter_*` field in neither list is not
   * known to the widget: it is never matched on a row (which would drop every row) and the widget says so instead.
   */
  clientFilterFields?: readonly string[]
  /** `filter_*` fields the client also matches against a second row field: a match in either one keeps the row. */
  clientFilterAlsoMatch?: Readonly<Record<string, string>>
  /** The href a widget stores for the list URL the user is on; a list default the widget would not know becomes explicit. */
  widgetHref?: (href: string) => string
  /**
   * Cursor-mode source behind the scope-context header (ADR-0038): the rows are one cursor page, the total comes from
   * this capped-count path, which takes the same `status` and `search` as the list request.
   */
  cappedCountPath?: string
  /** A list filtered in the browser: the widget narrows the rows with the list's own filter instead. */
  narrowRows?: (rows: unknown[], queryParams: DataTableQueryParams, activeSiteId: string | null) => unknown[]
  /** Totals over every match (AUT-2850): takes the same `status` and `search` as the list request. */
  aggregatePath?: string
}

/**
 * Widgets saved before the list had quick filters, and the default donut, use a bare `/workshop/orders` for "all
 * orders": only an explicit `filter_status` applies a quick filter to a widget.
 */
function withWidgetQuickFilter(queryParams: DataTableQueryParams): DataTableQueryParams {
  return queryParams.filters.some((filter) => filter.field === 'status')
    ? resolveWorkshopOrderQuickFilter(queryParams)
    : upgradeDueTodayLink(queryParams)
}

/** The list shows open orders by default, so a widget saved from it must say so. */
function explicitWorkshopOrderHref(href: string): string {
  const url = new URL(href, 'http://localhost')
  const filters = parseDataTableQueryParams(url.searchParams).filters
  const saysSo = filters.some((filter) => filter.field === 'status' || WORKSHOP_ORDER_STATUS_SCOPE_FIELDS.includes(filter.field))
  if (saysSo) return href
  url.searchParams.set('filter_status', 'open')
  return `${url.pathname}${url.search}`
}

/** The payables page is the bill list fixed to posted bills, so its widget is stored as exactly that list. */
function billListHref(href: string): string {
  const url = new URL(href, 'http://localhost')
  if (url.pathname !== APP_ROUTE_PATHS.payables) return href
  url.searchParams.set('filter_status', 'POSTED')
  return `/purchase-bills${url.search}`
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
    clientFilterFields: ['order_number', 'id', 'customer.first_name', 'customer.last_name', 'vehicle.make', 'vehicle.model', 'vehicle.plate'],
    // A "Kunde" segment carries the full customer name; widgets saved earlier carry the last name.
    clientFilterAlsoMatch: { 'customer.last_name': 'customer_name' },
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
    widgetHref: billListHref,
    // The list's status, due (`overdue`, `due_soon`, `skonto`, `pay_week`) and vendor filters, sent as the list sends them.
    serverFilterFields: ['status', 'due', 'vendorId'],
    clientFilterFields: ['vendor_invoice_number', 'vendor.name'],
    buildApiUrl: (queryParams) => {
      const params = new URLSearchParams()
      params.set('page', '1')
      params.set('pageSize', String(MAX_LIST_PAGE_SIZE))
      if (queryParams.sortField) params.set('sortBy', queryParams.sortField)
      if (queryParams.sortDirection) params.set('order', queryParams.sortDirection)
      const status = purchaseInvoiceStatusFilter(queryParams)
      if (status) params.set('status', status)
      const due = purchaseInvoiceDueFilter(queryParams)
      if (due) params.set('due', due)
      const vendorId = purchaseInvoiceVendorFilter(queryParams)
      if (vendorId) params.set('vendorId', vendorId)
      const search = resolveListSearch(queryParams, ['vendor_invoice_number'])?.trim()
      if (search) params.set('search', search)
      return `/api/purchase-invoices?${params.toString()}`
    },
  },
  {
    key: 'invoices',
    pathPrefix: '/sales/invoices',
    // `status` (incl. the derived OPEN and OVERDUE) is applied by the API, never again on a row.
    serverFilterFields: ['status'],
    clientFilterFields: ['invoice_number', 'customer.last_name'],
    cappedCountPath: '/api/sales/invoices/capped-count',
    aggregatePath: '/api/sales/invoices/aggregate',
    buildApiUrl: (queryParams) => {
      const params = new URLSearchParams({ pagination: 'cursor', limit: '25' })
      setStatusAndSearch(params, queryParams)
      return `/api/sales/invoices?${params.toString()}`
    },
  },
  {
    key: 'parts-shortages',
    // Listed before `purchase-orders`: the first matching prefix wins.
    pathPrefix: '/purchase-orders/shortages',
    buildApiUrl: () => '/api/parts-requisitions/shortages',
  },
  {
    key: 'workshop-pick-list',
    pathPrefix: '/workshop/pick-list',
    // The list's day filter (Heute / Morgen) lives in its URL; without it the API returns every pickable order.
    buildApiUrl: (_queryParams, searchParams) => {
      const when = searchParams.get('when')
      const day = when === 'today' || when === 'tomorrow' ? `&when=${when}` : ''
      return `/api/workshop/pick-list?page=1&pageSize=${MAX_LIST_PAGE_SIZE}${day}`
    },
  },
  {
    key: 'stock-transfers',
    pathPrefix: '/stock-transfers',
    serverFilterFields: ['status', 'todo'],
    buildApiUrl: () => '/api/stock-transfers',
    narrowRows: (rows, queryParams, activeSiteId) => filterAndSortTransfers(rows as StockTransfer[], queryParams, activeSiteId),
  },
  {
    key: 'purchase-orders',
    pathPrefix: '/purchase-orders',
    // The status chips (OPEN, ALL, none) map to an API status; the API applies it, the client never matches it on the row.
    serverFilterFields: ['status'],
    clientFilterFields: ['order_number', 'vendor.name'],
    buildApiUrl: (queryParams) =>
      buildDataTableUrl('/api/purchase-orders', withPurchaseOrderApiStatus(queryParams), {
        exactFilterMap: { status: 'status' },
        searchFallbackFilterFields: ['order_number', 'vendor.name'],
      }),
  },
  {
    key: 'sales-orders',
    pathPrefix: '/sales-orders',
    // `status` is one value or a comma list ("Offen" chip); the API applies it, as it does for the list.
    serverFilterFields: ['status'],
    clientFilterFields: ['order_number', 'customer.last_name', 'customer.company_name'],
    buildApiUrl: (queryParams) =>
      buildDataTableUrl('/api/sales-orders', queryParams, {
        exactFilterMap: { status: 'status' },
        searchFallbackFilterFields: ['order_number', 'customer.last_name', 'customer.company_name'],
      }),
  },
  {
    key: 'inventory',
    pathPrefix: '/inventory',
    // `name` is the list's search, `brand` and `location` are API parameters.
    serverFilterFields: ['name', 'brand', 'location'],
    clientFilterFields: ['sku'],
    buildApiUrl: (queryParams) => {
      const params = new URLSearchParams()
      params.set('page', '1')
      params.set('pageSize', String(MAX_LIST_PAGE_SIZE))
      const nameFilter = queryParams.filters.find((filter) => filter.field === 'name')?.value
      const effectiveSearch = queryParams.search ?? nameFilter
      if (effectiveSearch) params.set('search', effectiveSearch)
      const brandFilter = queryParams.filters.find((filter) => filter.field === 'brand')?.value
      if (brandFilter) params.set('brand', brandFilter)
      const locationFilter = queryParams.filters.find((filter) => filter.field === 'location')?.value
      if (locationFilter) params.set('location', locationFilter)
      return `/api/inventory?${params.toString()}`
    },
  },
  {
    key: 'customers',
    pathPrefix: '/customers',
    serverFilterFields: ['type', 'restricted', 'privacy_stale'],
    clientFilterFields: ['last_name', 'email', 'address_city'],
    buildApiUrl: (queryParams) => {
      const params = new URLSearchParams()
      params.set('page', '1')
      params.set('pageSize', String(MAX_LIST_PAGE_SIZE))
      if (queryParams.search) params.set('search', queryParams.search)
      if (queryParams.sortField) params.set('sortField', queryParams.sortField)
      if (queryParams.sortDirection) params.set('sortDirection', queryParams.sortDirection)
      for (const field of ['type', 'restricted', 'privacy_stale']) {
        const value = queryParams.filters.find((filter) => filter.field === field)?.value
        if (value) params.set(field, value)
      }
      return `/api/customers?${params.toString()}`
    },
  },
  {
    key: 'vendors',
    pathPrefix: '/vendors',
    serverFilterFields: [VENDOR_BRAND_FILTER_FIELD],
    clientFilterFields: ['name', 'email', 'account_number'],
    buildApiUrl: (queryParams) => {
      const brandIds = queryParams.filters.find((filter) => filter.field === VENDOR_BRAND_FILTER_FIELD)?.value
      return buildDataTableUrl('/api/vendors', queryParams, {
        searchFallbackFilterFields: ['name'],
        extraParams: brandIds ? { brandIds } : undefined,
      })
    },
  },
  {
    key: 'pickerl-due',
    pathPrefix: '/vehicles/pickerl-due',
    searchSentToApi: false,
    // `window` and `status` are API parameters; the row has no such field to match.
    serverFilterFields: ['window', 'status'],
    clientFilterFields: ['plate', 'vehicle', 'customer'],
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
    clientFilterFields: ['vehicle.plate', 'customer.last_name'],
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
    clientFilterFields: ['make', 'model', 'vin', 'plate', 'year'],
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
export type WidgetRowsResult = { rows: unknown[]; total: number; aggregate?: WidgetAggregate }

export function resolveWidgetSourceByPath(pathname: string): WidgetSourceDefinition | null {
  return widgetSourceDefinitions.find((source) => pathname.startsWith(source.pathPrefix)) ?? null
}

export type WidgetRequest = {
  apiUrl: string
  /** The server totals of the same filter; absent when the source has none or the widget narrows rows on the client. */
  aggregateUrl?: string
  /** Query params parsed from the widget href; they are applied on the client over the fetched rows (no search the API already applied). */
  queryParams: DataTableQueryParams
  /**
   * The client narrows the fetched rows by something the server total does not reflect: any `filter_*` value (the API
   * may not apply it, or only as a looser search term) or a search the API request does not carry.
   */
  hasClientOnlyFilters: boolean
  /** `filter_*` fields the source knows neither as API parameter nor as row field: not applied, never a silent 0. */
  unsupportedFilters: string[]
  /** The source's `clientFilterAlsoMatch`. */
  alsoMatch?: Readonly<Record<string, string>>
  /** The source is read under the scope context (ADR-0038): fetch only once it is ready, keyed by its digest. */
  scoped: boolean
  /** Set for a source with its own list filter; replaces the generic client filters. */
  narrowRows?: (rows: unknown[]) => unknown[]
}

/** The API request behind a widget href, or null when no widget source serves the href. */
/** `today` is the site day (`YYYY-MM-DD`) that "today" / "tomorrow" in the href resolve against. */
export function resolveWidgetRequest(href: string, today: string = viennaToday(), activeSiteId: string | null = null): WidgetRequest | null {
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
  const isServerField = (field: string) => source.serverFilterFields?.includes(field) ?? false
  const clientFilters = queryParams.filters.filter(
    (filter) => !isServerField(filter.field) && (source.clientFilterFields?.includes(filter.field) ?? false),
  )
  const unsupportedFilters = [
    ...new Set(
      queryParams.filters
        .filter((filter) => !isServerField(filter.field) && !(source.clientFilterFields?.includes(filter.field) ?? false))
        .map((filter) => filter.field),
    ),
  ]

  const narrow = source.narrowRows
  const hasClientOnlySearch = Boolean(queryParams.search?.trim()) && source.searchSentToApi === false
  const apiUrl = source.buildApiUrl(queryForDashboard, url.searchParams, today)
  const hasClientFilters = clientFilters.length > 0 || hasClientOnlySearch
  return {
    apiUrl,
    aggregateUrl: !hasClientFilters && unsupportedFilters.length === 0 ? aggregateUrlFor(source, apiUrl) : undefined,
    scoped: source.cappedCountPath !== undefined,
    // A search the API request carries is applied by the server only (same words/synonyms/typos as the list).
    queryParams: { ...queryParams, filters: clientFilters, search: hasClientOnlySearch ? queryParams.search : undefined },
    hasClientOnlyFilters: hasClientFilters,
    unsupportedFilters,
    narrowRows: narrow && ((rows) => narrow(rows, queryParams, activeSiteId)),
    alsoMatch: source.clientFilterAlsoMatch,
  }
}

/** The `status` and `search` of the list request, which count and aggregate paths take as well. */
function filterQuery(apiUrl: string): string {
  const { searchParams } = new URL(apiUrl, 'http://localhost')
  const params = new URLSearchParams()
  for (const key of ['status', 'search']) {
    const value = searchParams.get(key)
    if (value) params.set(key, value)
  }
  return params.toString()
}

function aggregateUrlFor(source: WidgetSourceDefinition, apiUrl: string): string | undefined {
  return source.aggregatePath ? `${source.aggregatePath}?${filterQuery(apiUrl)}` : undefined
}

/** One cursor page and the capped count of the same filter, both read under the active scope context. */
async function fetchScopedWidgetRows(apiUrl: string, countPath: string, signal: AbortSignal, scopeDigest?: string): Promise<WidgetRowsResult> {
  const { rows, count } = await fetchCursorPageWithCount<unknown>(apiUrl, `${countPath}?${filterQuery(apiUrl)}`, signal, scopeDigest)
  return { rows, total: Math.max(count, rows.length) }
}

/** Rows of one API URL, unfiltered: widgets with different client-side filters share them. */
export async function fetchWidgetRows(apiUrl: string, sourceKey: string, scope?: { signal: AbortSignal; digest?: string }): Promise<WidgetRowsResult> {
  const { cappedCountPath, aggregatePath } = widgetSourceDefinitions.find((source) => source.key === sourceKey) ?? {}
  const signal = scope?.signal ?? new AbortController().signal
  if (aggregatePath && apiUrl.startsWith(`${aggregatePath}?`)) {
    const aggregate = await fetchWidgetAggregate(apiUrl, signal, scope?.digest)
    return { rows: [], total: aggregate.count, aggregate }
  }
  if (cappedCountPath) {
    const page = await fetchScopedWidgetRows(apiUrl, cappedCountPath, signal, scope?.digest)
    return { ...page, rows: normalizeWidgetRows(sourceKey, page.rows) }
  }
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
  if (!request) return rows
  return request.narrowRows?.(rows) ?? applyClientFiltersAndSort(rows, request.queryParams, request.alsoMatch)
}
