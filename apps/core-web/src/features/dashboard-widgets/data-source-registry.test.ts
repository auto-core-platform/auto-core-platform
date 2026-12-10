import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchWidgetRows, resolveWidgetRequest } from './data-source-registry'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))

afterEach(() => vi.useRealTimers())

describe('fetchWidgetRows', () => {
  it('WHEN the widget request times out THEN it rejects instead of returning empty rows', async () => {
    vi.useFakeTimers()
    const { fetchWithAuth } = await import('@/api/client')
    vi.mocked(fetchWithAuth).mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))
        }),
    )

    const result = expect(fetchWidgetRows('/api/inventory', 'inventory')).rejects.toThrow(/timed out/)
    await vi.advanceTimersByTimeAsync(10_000)
    await result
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
