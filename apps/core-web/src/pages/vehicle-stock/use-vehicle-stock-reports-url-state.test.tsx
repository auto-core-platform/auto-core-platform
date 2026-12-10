import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { useVehicleStockReportsUrlState } from './use-vehicle-stock-reports-url-state'

function setup(url: string) {
  const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={[url]}>{children}</MemoryRouter>
  return renderHook(() => ({ url: useVehicleStockReportsUrlState(), location: useLocation() }), { wrapper })
}

describe('useVehicleStockReportsUrlState', () => {
  it('reads tab, date range and filters from the URL on first render', () => {
    const { result } = setup('/r?tab=margin&from=2026-10-01&to=2026-12-31&bucket=over_90&inventory_role=USED&stock_status=RESERVED&page=3&sort=cost_basis:desc&q=W-1')
    expect(result.current.url.state).toEqual({
      tab: 'margin', from: '2026-10-01', to: '2026-12-31', bucket: 'over_90', inventoryRole: 'USED', stockStatus: 'RESERVED', page: 3, sort: 'cost_basis:desc', q: 'W-1',
    })
  })

  it('falls back to defaults for invalid values', () => {
    const { result } = setup('/r?tab=x&bucket=nope&page=-2&from=abc&inventory_role=BAD')
    const { state } = result.current.url
    expect(state).toMatchObject({ tab: 'age', bucket: 'ALL', inventoryRole: 'ALL', page: 1 })
    expect(state.from).toMatch(/^\d{4}-01-01$/)
  })

  it('writes changes into the URL and drops defaults', () => {
    const { result } = setup('/r')
    act(() => result.current.url.update({ bucket: 'over_90', page: 2 }))
    expect(result.current.location.search).toBe('?bucket=over_90&page=2')
    act(() => result.current.url.update({ bucket: 'ALL', page: 1 }))
    expect(result.current.location.search).toBe('')
  })
})
