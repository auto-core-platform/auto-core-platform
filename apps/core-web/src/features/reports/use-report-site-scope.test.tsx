import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthSession } from '@/api/auth-session'
import { useReportSiteScope } from './report-site-scope'

vi.mock('@/api/auth-session', () => ({ useAuthSession: vi.fn() }))
vi.mock('@/api/sites', () => ({ useMySites: () => ({ data: [{ id: 's-w', name: 'Wien' }, { id: 's-g', name: 'Graz' }] }) }))

function withActiveSite(activeSiteId: string | null) {
  vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId } } as unknown as ReturnType<typeof useAuthSession>)
}

describe('useReportSiteScope', () => {
  beforeEach(() => vi.clearAllMocks())

  it('defaults to the active site and sends no siteId', () => {
    withActiveSite('s-w')
    const { result } = renderHook(() => useReportSiteScope())
    expect(result.current).toMatchObject({ value: 's-w', siteId: undefined, isAll: false, selectedName: 'Wien' })
  })

  it('falls back to all sites, and sends ALL, when there is no active site', () => {
    withActiveSite(null)
    const { result } = renderHook(() => useReportSiteScope())
    expect(result.current).toMatchObject({ value: 'ALL', siteId: 'ALL', isAll: true, selectedName: null })
  })

  it('sends the chosen site, or ALL, and adds the site column only for all', () => {
    withActiveSite('s-w')
    const { result } = renderHook(() => useReportSiteScope())
    act(() => result.current.select('s-g'))
    expect(result.current).toMatchObject({ value: 's-g', siteId: 's-g', selectedName: 'Graz' })
    expect(result.current.columnHeader('Standort')).toEqual([])
    act(() => result.current.select('ALL'))
    expect(result.current).toMatchObject({ siteId: 'ALL', isAll: true })
    expect(result.current.columnHeader('Standort')).toEqual(['Standort'])
    expect(result.current.columnCell('s-g', '—')).toEqual(['Graz'])
  })
})
