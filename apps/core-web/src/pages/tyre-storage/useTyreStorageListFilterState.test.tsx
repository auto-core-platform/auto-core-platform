import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'

import { useTyreStorageListFilterState } from './useTyreStorageListFilterState'

vi.mock('@/api/customers', () => ({
  useCustomer: (id: string) => ({
    data: id
      ? { id, type: 'PRIVATE', first_name: 'Max', last_name: 'Muster' }
      : undefined,
  }),
}))

function createWrapper(initialEntry: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[initialEntry]}>{children}</MemoryRouter>
      </QueryClientProvider>
    )
  }
}

describe('useTyreStorageListFilterState', () => {
  // AUT-1122 scenario 4
  it('persists status=IN_STORAGE and plate=W-1130QA in URL query and restores them on reload', () => {
    const firstRender = renderHook(
      () => ({
        state: useTyreStorageListFilterState(),
        location: useLocation(),
      }),
      { wrapper: createWrapper('/workshop/tyre-storage') },
    )

    act(() => {
      firstRender.result.current.state.setStatus('IN_STORAGE')
    })
    act(() => {
      firstRender.result.current.state.setSearch('W-1130QA')
    })

    const savedUrl = `${firstRender.result.current.location.pathname}${firstRender.result.current.location.search}`
    expect(savedUrl).toContain('status=IN_STORAGE')
    expect(savedUrl).toContain('plate=W-1130QA')

    // Simulate reload by mounting a fresh hook with the saved URL.
    const reloaded = renderHook(() => useTyreStorageListFilterState(), {
      wrapper: createWrapper(savedUrl),
    })

    expect(reloaded.result.current.status).toBe('IN_STORAGE')
    expect(reloaded.result.current.search).toBe('W-1130QA')
  })

  it('restores customer, season, location, due range and due toggle from a deep link URL', () => {
    const deepLink =
      '/workshop/tyre-storage?plate=W-99&customerId=cust-1&season=WINTER&status=ON_VEHICLE&locationId=loc-1&dueFrom=2026-03-01&dueTo=2026-04-01&view=due'
    const { result } = renderHook(() => useTyreStorageListFilterState(), {
      wrapper: createWrapper(deepLink),
    })

    expect(result.current.search).toBe('W-99')
    expect(result.current.customerFilter?.id).toBe('cust-1')
    expect(result.current.season).toBe('WINTER')
    expect(result.current.status).toBe('ON_VEHICLE')
    expect(result.current.locationId).toBe('loc-1')
    expect(result.current.dueFrom).toBe('2026-03-01')
    expect(result.current.dueTo).toBe('2026-04-01')
    expect(result.current.viewMode).toBe('due')
  })
})
