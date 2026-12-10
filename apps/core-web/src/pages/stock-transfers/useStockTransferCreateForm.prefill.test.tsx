import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useStockTransferCreateForm } from './useStockTransferCreateForm'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeSiteId: 'site-grz' } }) }))
vi.mock('@/api/inventory', () => ({
  useInventory: () => ({ data: undefined, isFetching: false }),
  useInventoryStockAtSite: () => ({ data: undefined }),
}))
vi.mock('@/api/locations', () => ({ useLocations: () => ({ data: [] }) }))
vi.mock('@/api/sites', () => ({
  useMySites: () => ({ data: [{ id: 'site-vie' }, { id: 'site-grz' }] }),
  useSiteDirectory: () => ({ data: [{ id: 'site-vie' }, { id: 'site-grz' }] }),
}))

const prefill = { fromSiteId: 'site-vie', part: { id: 'item-1', sku: 'AF-1012-HEL', name: 'Luftfilter' }, quantity: '1' }

describe('useStockTransferCreateForm prefill', () => {
  it('starts with source site, active site as destination and the part as line', () => {
    const { result } = renderHook(() => useStockTransferCreateForm(true, prefill))
    expect(result.current.fromSiteId).toBe('site-vie')
    expect(result.current.toSiteId).toBe('site-grz')
    expect(result.current.lines).toEqual([
      { catalogItemId: 'item-1', sku: 'AF-1012-HEL', name: 'Luftfilter', requestedQty: '1' },
    ])
  })

  it('returns to the prefill on reset and has no lines without one', () => {
    const { result } = renderHook(() => useStockTransferCreateForm(true, prefill))
    act(() => result.current.updateLine('item-1', { requestedQty: '5' }))
    act(() => result.current.reset())
    expect(result.current.lines[0].requestedQty).toBe('1')
    const plain = renderHook(() => useStockTransferCreateForm(true))
    expect(plain.result.current.fromSiteId).toBe('site-vie')
    expect(plain.result.current.lines).toEqual([])
  })
})

describe('useStockTransferCreateForm two sites', () => {
  it('preselects the other site as source and lists every site on both sides', () => {
    const { result } = renderHook(() => useStockTransferCreateForm(true))
    expect(result.current.toSiteId).toBe('site-grz')
    expect(result.current.fromSiteId).toBe('site-vie')
    expect(result.current.sites).toHaveLength(2)
  })

  it('swaps the direction', () => {
    const { result } = renderHook(() => useStockTransferCreateForm(true))
    act(() => result.current.swapSites())
    expect(result.current.fromSiteId).toBe('site-grz')
    expect(result.current.toSiteId).toBe('site-vie')
  })
})
