import { afterEach, describe, expect, it, vi } from 'vitest'
import { RequestTimeoutError } from '@/api/request-timeout'
import { fetchWidgetRows, filterWidgetRows, resolveWidgetRequest, widgetHrefForList } from './data-source-registry'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))

afterEach(() => vi.useRealTimers())

describe('fetchWidgetRows', () => {
  it('WHEN the widget request times out THEN it rejects with REQUEST_TIMEOUT instead of returning empty rows', async () => {
    const { fetchWithAuth } = await import('@/api/client')
    vi.mocked(fetchWithAuth).mockRejectedValue(new RequestTimeoutError())

    await expect(fetchWidgetRows('/api/inventory', 'inventory')).rejects.toMatchObject({ code: 'REQUEST_TIMEOUT' })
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
    const request = resolveWidgetRequest('/vehicles/pickerl-due?search=golf')
    expect(request?.queryParams.search).toBe('golf')
    expect(request?.hasClientOnlyFilters).toBe(true)
  })
})
