import { afterEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from './client'
import { fetchAllWorkshopOrders } from './workshop'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

const request = vi.mocked(fetchWithAuth)
const SORTED = { page: 3, pageSize: 10, sortField: 'customer', sortDirection: 'asc' as const, search: '', filters: [] }

/** An offset list of `total` orders, answered page by page like the API. */
function serve(total: number) {
  request.mockImplementation(async (url) => {
    const params = new URL(String(url), 'http://test').searchParams
    const page = Number(params.get('page'))
    const pageSize = Number(params.get('pageSize'))
    const data = Array.from({ length: Math.max(0, Math.min(pageSize, total - (page - 1) * pageSize)) }, (_, index) => ({
      id: `wo-${(page - 1) * pageSize + index}`,
    }))
    return new Response(JSON.stringify({ data, meta: { total, page, pageSize, pageCount: Math.ceil(total / pageSize) } }))
  })
}

describe('fetchAllWorkshopOrders (AUT-4023)', () => {
  afterEach(() => vi.clearAllMocks())

  it('loads every page from the first one with the chosen sort and 100 rows per request', async () => {
    serve(211)

    const result = await fetchAllWorkshopOrders(SORTED, { cap: 2000 })

    expect(result.rows.map((row) => row.id)).toEqual(Array.from({ length: 211 }, (_, index) => `wo-${index}`))
    expect(result.capped).toBe(false)
    const sent = request.mock.calls.map(([url]) => new URL(String(url), 'http://test').searchParams)
    expect(sent.map((params) => params.get('page'))).toEqual(['1', '2', '3'])
    expect(sent.every((params) => params.get('pageSize') === '100' && params.get('sortField') === 'customer' && params.get('sortDirection') === 'asc')).toBe(true)
  })

  it('stops at the cap and says that rows were left out', async () => {
    serve(450)

    const result = await fetchAllWorkshopOrders(SORTED, { cap: 200 })

    expect(result.rows).toHaveLength(200)
    expect(result.capped).toBe(true)
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('returns no rows for an empty list', async () => {
    serve(0)

    expect(await fetchAllWorkshopOrders(SORTED, { cap: 2000 })).toEqual({ rows: [], capped: false })
  })

  it('fails when a page fails, so no partial file is written', async () => {
    request.mockResolvedValue(new Response('{}', { status: 500 }))

    await expect(fetchAllWorkshopOrders(SORTED, { cap: 2000 })).rejects.toThrow('Failed to fetch workshop orders')
  })
})
