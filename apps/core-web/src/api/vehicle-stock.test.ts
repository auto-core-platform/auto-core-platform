import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from './client'
import { fetchAllVehicleStockAgeRows, fetchAllVehicleStockMarginRows, isVehicleStockCursorMode, vehicleGewaehrleistungKeys } from './vehicle-stock'
import type { components } from './generated/openapi'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

describe('vehicleGewaehrleistungKeys', () => {
  it('separates due-window caches while sharing a domain root', () => {
    expect(vehicleGewaehrleistungKeys.all).toEqual(['vehicle-gewaehrleistung'])
    expect(vehicleGewaehrleistungKeys.due(30, 'ACTIVE')).not.toEqual(vehicleGewaehrleistungKeys.due(60, 'ACTIVE'))
    expect(vehicleGewaehrleistungKeys.due(30, 'ACTIVE')).not.toEqual(vehicleGewaehrleistungKeys.due(30, 'DONE'))
    expect(vehicleGewaehrleistungKeys.due(30, 'ACTIVE')).toEqual(['vehicle-gewaehrleistung', 'due', 30, 'ACTIVE'])
    expect(vehicleGewaehrleistungKeys.due(30, 'ACTIVE', 'ALL')).not.toEqual(vehicleGewaehrleistungKeys.due(30, 'ACTIVE'))
  })
})

it('exposes warranty notes as nullable strings in generated sale contracts', () => {
  const createNote: components['schemas']['CreateVehicleSaleDto']['gewaehrleistung_note'] = 'Notiz'
  const updateNote: components['schemas']['PatchVehicleSaleDto']['gewaehrleistung_note'] = null
  expect(createNote).toBe('Notiz')
  expect(updateNote).toBeNull()
})

describe('isVehicleStockCursorMode', () => {
  // Regression (AUT-890): the API refuses cursor paging without a status that excludes the merged draft purchases
  // (LIST_CURSOR_STOCK_FILTER_REQUIRED) and for non-whitelisted sorts, so those states must stay on offset paging.
  it.each([
    ['IN_STOCK', undefined, true],
    ['RESERVED', 'make', true],
    ['SOLD', 'make', false],
    ['RESERVED', 'updatedAt', true],
    [undefined, undefined, false],
    ['ON_ORDER', 'make', true],
    ['PURCHASE_DRAFT', 'make', false],
    ['IN_STOCK', 'stock_status', true],
    ['unknown', 'make', false],
  ])('status %s + sortField %s -> cursor mode %s', (stockStatus, sortField, expected) => {
    expect(isVehicleStockCursorMode({ stockStatus, sortField })).toBe(expected)
  })
})

describe('report CSV export paging (AUT-1719)', () => {
  const pageOf = (start: number, count: number, pageCount: number) => ({
    ok: true,
    json: async () => ({ data: Array.from({ length: count }, (_, i) => ({ id: `v-${start + i}` })), meta: { pageCount }, summary: { totals: { cost_basis: '9500.00' } } }),
  }) as Response

  beforeEach(() => vi.mocked(fetchWithAuth).mockReset())

  it('WHEN 30 vehicles span 2 pages THEN all rows are loaded with the same filters', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValueOnce(pageOf(0, 25, 2)).mockResolvedValueOnce(pageOf(25, 5, 2))
    const result = await fetchAllVehicleStockAgeRows({ bucket: 'over_90', stock_status: 'IN_STOCK' }, 2000)
    expect(result.rows).toHaveLength(30)
    expect(result.capped).toBe(false)
    expect(result.costBasisTotal).toBe('9500.00')
    const urls = vi.mocked(fetchWithAuth).mock.calls.map(([url]) => String(url))
    expect(urls).toHaveLength(2)
    expect(urls[1]).toContain('page=2')
    expect(urls[1]).toContain('limit=100')
    expect(urls[1]).toContain('bucket=over_90')
    expect(urls[1]).toContain('stock_status=IN_STOCK')
  })

  it('WHEN the margin report exceeds the row cap THEN rows are cut and flagged as capped', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValueOnce(pageOf(0, 100, 3)).mockResolvedValueOnce(pageOf(100, 100, 3))
    const result = await fetchAllVehicleStockMarginRows({ from: '2026-01-01', to: '2026-12-31' }, 150)
    expect(result.rows).toHaveLength(150)
    expect(result.capped).toBe(true)
    expect(vi.mocked(fetchWithAuth)).toHaveBeenCalledTimes(2)
    expect(String(vi.mocked(fetchWithAuth).mock.calls[0]![0])).toContain('from=2026-01-01')
  })

  it('WHEN a page fails THEN the export rejects', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValueOnce({ ok: false } as Response)
    await expect(fetchAllVehicleStockAgeRows({}, 2000)).rejects.toThrow()
  })
})
