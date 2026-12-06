import { describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from './client'
import { buildAccountingExportReadinessQuery, fetchAllAccountingExportReadinessRows } from './useAccountingExportReadiness'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

const params = { legalEntityId: 'le-1', dateFrom: '2026-12-01', dateTo: '2026-12-31', search: 'RE' }
const pageResponse = (ids: number[], page: number, pageCount: number, total: number) =>
  ({ ok: true, json: async () => ({ data: ids.map((n) => ({ id: `d${n}` })), meta: { total, page, limit: 100, pageCount } }) }) as Response

describe('fetchAllAccountingExportReadinessRows', () => {
  it('loads every page with the same filters and the largest page size', async () => {
    vi.mocked(fetchWithAuth)
      .mockResolvedValueOnce(pageResponse([1, 2], 1, 2, 3))
      .mockResolvedValueOnce(pageResponse([3], 2, 2, 3))
    const result = await fetchAllAccountingExportReadinessRows(params, 2000)
    expect(result.rows.map((row) => row.id)).toEqual(['d1', 'd2', 'd3'])
    expect(result.capped).toBe(false)
    const urls = vi.mocked(fetchWithAuth).mock.calls.map(([url]) => new URLSearchParams(String(url).split('?')[1]))
    expect(urls.map((u) => u.get('page'))).toEqual(['1', '2'])
    expect(urls.every((u) => u.get('limit') === '100' && u.get('search') === 'RE')).toBe(true)
  })

  it('stops at the cap and reports that matches were cut', async () => {
    vi.mocked(fetchWithAuth).mockReset().mockResolvedValue(pageResponse([1, 2], 1, 5, 10))
    const result = await fetchAllAccountingExportReadinessRows(params, 3)
    expect(result.rows).toHaveLength(3)
    expect(result.capped).toBe(true)
  })
})


describe('buildAccountingExportReadinessQuery', () => {
  it('serializes the legal entity and period, and omits filters that are not set', () => {
    expect(
      buildAccountingExportReadinessQuery({
        legalEntityId: 'le-1',
        dateFrom: '2026-03-01',
        dateTo: '2026-03-31',
      }),
    ).toBe('legalEntityId=le-1&dateFrom=2026-03-01&dateTo=2026-03-31')
  })

  it('adds reason, document type, search and paging when they are set', () => {
    const params = new URLSearchParams(
      buildAccountingExportReadinessQuery({
        legalEntityId: 'le-1',
        dateFrom: '2026-03-01',
        dateTo: '2026-03-31',
        reason: 'UNSUPPORTED_EXPORT_COUNTRY',
        documentKind: 'CREDIT_NOTE',
        search: 'RE 2026',
        page: 2,
        limit: 25,
      }),
    )

    expect(params.get('reason')).toBe('UNSUPPORTED_EXPORT_COUNTRY')
    expect(params.get('documentKind')).toBe('CREDIT_NOTE')
    expect(params.get('search')).toBe('RE 2026')
    expect(params.get('page')).toBe('2')
    expect(params.get('limit')).toBe('25')
  })

  it('sends the sorted column and direction when the table is sorted', () => {
    const params = new URLSearchParams(
      buildAccountingExportReadinessQuery({
        legalEntityId: 'le-1',
        dateFrom: '2026-03-01',
        dateTo: '2026-03-31',
        sortField: 'site',
        sortDirection: 'desc',
      }),
    )

    expect(params.get('sortField')).toBe('site')
    expect(params.get('sortDirection')).toBe('desc')
  })
})
