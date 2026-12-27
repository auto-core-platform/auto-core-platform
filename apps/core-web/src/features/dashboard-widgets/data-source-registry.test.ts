import { afterEach, describe, expect, it, vi } from 'vitest'
import { RequestTimeoutError } from '@/api/request-timeout'
import { fetchCursorPageWithCount } from '@/api/cursor-list'
import { WORKSHOP_ORDER_EXACT_FILTER_MAP } from '@/api/workshop-order-filters'
import { fetchWidgetRows, filterWidgetRows, resolveWidgetRequest, widgetHrefForList } from './data-source-registry'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))

afterEach(() => vi.useRealTimers())

vi.mock('@/api/cursor-list', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/cursor-list')>()),
  fetchCursorPageWithCount: vi.fn(),
}))

describe('fetchWidgetRows', () => {
  it('WHEN the widget request times out THEN it rejects with REQUEST_TIMEOUT instead of returning empty rows', async () => {
    const { fetchWithAuth } = await import('@/api/client')
    vi.mocked(fetchWithAuth).mockRejectedValue(new RequestTimeoutError())

    await expect(fetchWidgetRows('/api/inventory', 'inventory')).rejects.toMatchObject({ code: 'REQUEST_TIMEOUT' })
  })
})

describe('fetchWidgetRows of a source with a capped count (AUT-2994)', () => {
  it('names a company without a contact person in the invoice rows', async () => {
    const customer = { type: 'COMPANY', company_name: 'Taxi Muster KG', first_name: '', last_name: '' }
    vi.mocked(fetchCursorPageWithCount).mockResolvedValue({ rows: [{ id: 'inv-1', customer }], count: 1 } as never)

    const { rows } = await fetchWidgetRows('/api/sales/invoices?pagination=cursor&limit=25', 'invoices')

    expect(rows).toEqual([{ id: 'inv-1', customer_name: 'Taxi Muster KG', customer: { ...customer, last_name: 'Taxi Muster KG' } }])
  })
})

describe('resolveWidgetRequest purchase orders (AUT-1566)', () => {
  it.each([
    ['no status param', '/purchase-orders', 'in_transit'],
    ['filter_status=OPEN', '/purchase-orders?filter_status=OPEN', 'in_transit'],
    ['filter_status=ALL', '/purchase-orders?filter_status=ALL', null],
    ['filter_status=COMPLETED', '/purchase-orders?filter_status=COMPLETED', 'COMPLETED'],
    ['filter_status=DRAFT', '/purchase-orders?filter_status=DRAFT', 'DRAFT'],
  ])('WHEN the href has %s THEN the API gets the matching status and no client filter remains', (_name, href, status) => {
    const request = resolveWidgetRequest(href)
    const apiStatus = new URL(request?.apiUrl ?? '', 'http://localhost').searchParams.get('status')
    expect(apiStatus).toBe(status)
    expect(request?.queryParams.filters).toEqual([])
    expect(request?.hasClientOnlyFilters).toBe(false)
  })

  it('WHEN the href is sorted by supplier THEN the API gets sortField=vendor.name (AUT-3295)', () => {
    const request = resolveWidgetRequest('/purchase-orders?sortField=vendor&sortDirection=asc')
    const params = new URL(request?.apiUrl ?? '', 'http://localhost').searchParams
    expect(params.get('sortField')).toBe('vendor.name')
    expect(params.get('sortDirection')).toBe('asc')
  })
})

describe('resolveWidgetRequest vehicles kind (AUT-1758)', () => {
  it.each([
    ['no kind (list default)', '/vehicles', 'customer'],
    ['kind=customer', '/vehicles?kind=customer', 'customer'],
    ['kind=stock', '/vehicles?kind=stock', 'stock'],
    ['kind=all', '/vehicles?kind=all', 'all'],
    ['an unknown kind', '/vehicles?kind=bogus', 'customer'],
  ])('WHEN the href has %s THEN the API gets vehicleKind=%s', (_name, href, vehicleKind) => {
    const request = resolveWidgetRequest(href)
    const url = new URL(request?.apiUrl ?? '', 'http://localhost')
    expect(url.pathname).toBe('/api/vehicles')
    expect(url.searchParams.get('vehicleKind')).toBe(vehicleKind)
  })
})

describe('resolveWidgetRequest workshop orders (AUT-2034)', () => {
  it.each([
    ['a bare href (all orders, as saved widgets and the status donut mean it)', '/workshop/orders', null, null],
    ['filter_status=open', '/workshop/orders?filter_status=open', 'SCHEDULED,INTAKE,IN_PROGRESS', null],
    ['filter_status=waiting', '/workshop/orders?filter_status=waiting', 'SCHEDULED,INTAKE,IN_PROGRESS', 'true'],
    ['filter_status=ready', '/workshop/orders?filter_status=ready', 'COMPLETED', null],
    ['filter_status=all', '/workshop/orders?filter_status=all', null, null],
    ['filter_status=INVOICED', '/workshop/orders?filter_status=INVOICED', 'INVOICED', null],
  ])('WHEN the href has %s THEN the API applies it and the client keeps no status filter', (_name, href, statuses, waiting) => {
    const request = resolveWidgetRequest(href)
    const params = new URL(request?.apiUrl ?? '', 'http://localhost').searchParams
    expect(params.get('statuses')).toBe(statuses)
    expect(params.get('waitingTasks')).toBe(waiting)
    expect(request?.hasClientOnlyFilters).toBe(false)
  })
})

describe('widgetHrefForList workshop orders (AUT-2034)', () => {
  it.each([
    ['the default view becomes explicitly open', '/workshop/orders', '/workshop/orders?filter_status=open'],
    ['a quick filter stays', '/workshop/orders?filter_status=waiting', '/workshop/orders?filter_status=waiting'],
    ['an explicit status filter stays', '/workshop/orders?filter_statuses=COMPLETED', '/workshop/orders?filter_statuses=COMPLETED'],
    ['a search keeps its params and gets the open filter', '/workshop/orders?search=golf', '/workshop/orders?search=golf&filter_status=open'],
  ])('WHEN a widget is saved from %s', (_name, href, stored) => {
    expect(widgetHrefForList('workshop-orders', href)).toBe(stored)
  })

  it('WHEN the widget source has no list default THEN the href is stored unchanged', () => {
    expect(widgetHrefForList('vehicles', '/vehicles?kind=stock')).toBe('/vehicles?kind=stock')
  })

  it('WHEN the default status donut href is requested THEN completed, invoiced and cancelled orders stay included', () => {
    const params = new URL(resolveWidgetRequest('/workshop/orders')?.apiUrl ?? '', 'http://localhost').searchParams
    expect(params.get('statuses')).toBeNull()
  })
})

describe('gewaehrleistung-due widget source (AUT-1782)', () => {
  it.each([
    ['/vehicles/gewaehrleistung-due?days=30', '30'],
    ['/vehicles/gewaehrleistung-due?days=90', '90'],
    ['/vehicles/gewaehrleistung-due?days=45', '30'],
    ['/vehicles/gewaehrleistung-due', '30'],
  ])('WHEN the widget href is %s THEN the API gets the same window and the active stand as the list', (href, days) => {
    const url = new URL(resolveWidgetRequest(href)?.apiUrl ?? '', 'http://localhost')
    expect(url.pathname).toBe('/api/vehicle-stock/gewaehrleistung-due')
    expect(url.searchParams.get('endsWithinDays')).toBe(days)
    expect(url.searchParams.get('followUpStand')).toBe('ACTIVE')
  })
})

describe('resolveWidgetRequest search (AUT-2845)', () => {
  it.each([
    ['customers, two words', '/customers?search=Huber%20Anna', 'Huber Anna'],
    ['vehicles, a synonym', '/vehicles?search=VW%20Golf', 'VW Golf'],
    ['workshop orders', '/workshop/orders?search=VW%20Golf&filter_status=all', 'VW Golf'],
    ['purchase bills', '/purchase-bills?search=Huber%20Anna', 'Huber Anna'],
    ['invoices (capped count)', '/sales/invoices?search=Huber%20Anna', 'Huber Anna'],
    ['purchase orders', '/purchase-orders?search=VW%20Golf', 'VW Golf'],
    ['sales orders', '/sales-orders?search=Huber%20Anna', 'Huber Anna'],
    ['inventory', '/inventory?search=Brems%20Scheibe', 'Brems Scheibe'],
    ['vendors', '/vendors?search=Huber%20Anna', 'Huber Anna'],
  ])('WHEN the %s href has a multi-word search THEN the API gets the whole search and the client does not filter it again', (_name, href, search) => {
    const request = resolveWidgetRequest(href)
    expect(new URL(request?.apiUrl ?? '', 'http://localhost').searchParams.get('search')).toBe(search)
    expect(request?.queryParams.search).toBeUndefined()
    expect(request?.hasClientOnlyFilters).toBe(false)
    const rows = [{ make: 'Volkswagen', model: 'Golf', name: 'Anna Huber' }]
    expect(filterWidgetRows(rows, request)).toEqual(rows)
  })

  it('WHEN the source sends no search to the API THEN the client keeps the search', () => {
    const request = resolveWidgetRequest('/stock-transfers?search=golf')
    expect(request?.queryParams.search).toBe('golf')
    expect(request?.hasClientOnlyFilters).toBe(true)
  })
})

/** Every `filter_*` field each widget source's list can carry, with where the widget applies it (AUT-2844). */
const LIST_FILTERS: Array<{ source: string; path: string; field: string; value: string; apiParam?: string; client?: true }> = [
  { source: 'workshop-orders', path: '/workshop/orders', field: 'status', value: 'INVOICED', apiParam: 'statuses' },
  { source: 'workshop-orders', path: '/workshop/orders', field: 'order_number', value: 'WO-1', client: true },
  ...Object.entries(WORKSHOP_ORDER_EXACT_FILTER_MAP).map(([field, apiParam]) => ({
    source: 'workshop-orders',
    path: '/workshop/orders',
    field,
    value: field === 'estimate_state' ? 'APPROVED' : field === 'statuses' ? 'INVOICED' : field === 'waiting_tasks' ? 'true' : field.startsWith('scheduled') ? '2026-12-01' : 'id-1',
    apiParam,
  })),
  { source: 'purchase-orders', path: '/purchase-orders', field: 'order_number', value: 'PO-1', client: true as const },
  { source: 'vendors', path: '/vendors', field: 'name', value: 'Muster', client: true as const },
  { source: 'purchase-bills', path: '/purchase-bills', field: 'status', value: 'POSTED', apiParam: 'status' },
  { source: 'purchase-bills', path: '/purchase-bills', field: 'due', value: 'overdue', apiParam: 'due' },
  { source: 'purchase-bills', path: '/purchase-bills', field: 'vendorId', value: 'v-1', apiParam: 'vendorId' },
  { source: 'purchase-bills', path: '/purchase-bills', field: 'document', value: 'missing', apiParam: 'document' },
  { source: 'purchase-bills', path: '/purchase-bills', field: 'vendor_invoice_number', value: 'R-1', client: true },
  { source: 'invoices', path: '/sales/invoices', field: 'status', value: 'OVERDUE', apiParam: 'status' },
  { source: 'purchase-orders', path: '/purchase-orders', field: 'status', value: 'DRAFT', apiParam: 'status' },
  { source: 'sales-orders', path: '/sales-orders', field: 'status', value: 'DRAFT,CONFIRMED', apiParam: 'status' },
  { source: 'sales-orders', path: '/sales-orders', field: 'order_number', value: 'SO-1', client: true },
  { source: 'inventory', path: '/inventory', field: 'name', value: 'Filter', apiParam: 'search' },
  { source: 'inventory', path: '/inventory', field: 'brand', value: 'Bosch', apiParam: 'brand' },
  { source: 'inventory', path: '/inventory', field: 'location', value: 'A-1', apiParam: 'location' },
  { source: 'customers', path: '/customers', field: 'type', value: 'COMPANY', apiParam: 'type' },
  { source: 'customers', path: '/customers', field: 'restricted', value: 'true', apiParam: 'restricted' },
  { source: 'customers', path: '/customers', field: 'privacy_stale', value: 'true', apiParam: 'privacy_stale' },
  { source: 'vendors', path: '/vendors', field: 'supportedBrands', value: '1,2', apiParam: 'brandIds' },
  { source: 'pickerl-due', path: '/vehicles/pickerl-due', field: 'window', value: '90', apiParam: 'window' },
  { source: 'pickerl-due', path: '/vehicles/pickerl-due', field: 'status', value: 'OVERDUE', apiParam: 'status' },
]

describe('resolveWidgetRequest list filters (AUT-2844)', () => {
  it.each(LIST_FILTERS)(
    'WHEN the $source list is filtered by $field=$value THEN the widget sends it to the API or matches it on the row, never a silent 0',
    ({ path, field, value, apiParam, client }) => {
      const request = resolveWidgetRequest(`${path}?filter_${field}=${encodeURIComponent(value)}`)
      expect(request?.unsupportedFilters).toEqual([])
      if (apiParam) {
        const sent = new URL(request?.apiUrl ?? '', 'http://localhost').searchParams.get(apiParam)
        expect(sent).toContain(value.split(',')[0])
        // Applied by the API exactly: the client does not match it again on a row.
        expect(request?.queryParams.filters).toEqual([])
      }
      if (client) expect(request?.queryParams.filters).toHaveLength(1)
    },
  )

  it.each(['workshop-orders', 'purchase-bills', 'invoices', 'purchase-orders', 'sales-orders', 'inventory', 'customers', 'vendors', 'vehicles', 'pickerl-due', 'gewaehrleistung-due'])(
    'WHEN the %s widget href has a filter the source does not know THEN it is reported and not matched on rows',
    (source) => {
      const path = {
        'workshop-orders': '/workshop/orders',
        'purchase-bills': '/purchase-bills',
        invoices: '/sales/invoices',
        'purchase-orders': '/purchase-orders',
        'sales-orders': '/sales-orders',
        inventory: '/inventory',
        customers: '/customers',
        vendors: '/vendors',
        vehicles: '/vehicles',
        'pickerl-due': '/vehicles/pickerl-due',
        'gewaehrleistung-due': '/vehicles/gewaehrleistung-due',
      }[source]
      const request = resolveWidgetRequest(`${path}?filter_madeUpFilter=x`)
      expect(request?.unsupportedFilters).toEqual(['madeUpFilter'])
      expect(request?.queryParams.filters).toEqual([])
    },
  )
})

describe('widgetHrefForList payables (AUT-2767)', () => {
  it('WHEN a widget is added from the payables page THEN it is stored as the bill list of posted bills', () => {
    expect(widgetHrefForList('purchase-bills', '/finance/payables?filter_due=overdue&filter_vendorId=v-1')).toBe(
      '/purchase-bills?filter_due=overdue&filter_vendorId=v-1&filter_status=POSTED',
    )
    expect(widgetHrefForList('purchase-bills', '/finance/payables?filter_status=DRAFT')).toBe('/purchase-bills?filter_status=POSTED')
  })

  it('WHEN a widget is added from the bill list THEN its href stays as it is', () => {
    expect(widgetHrefForList('purchase-bills', '/purchase-bills?filter_status=DRAFT')).toBe('/purchase-bills?filter_status=DRAFT')
  })
})
