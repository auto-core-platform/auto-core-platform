import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'

import { TYRE_STORAGE_FILTER_ALL } from '@/features/tyre-storage/tyre-storage-list-constants'
import { useTyreStorageListFilterState } from './useTyreStorageListFilterState'

const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111'
const LOCATION_ID = '22222222-2222-4222-8222-222222222222'
const MISSING_CUSTOMER_ID = '99999999-9999-4999-8999-999999999999'

vi.mock('@/api/customers', () => ({
  useCustomer: (id: string) =>
    id === '99999999-9999-4999-8999-999999999999'
      ? { data: undefined, isError: true }
      : {
          data: id ? { id, type: 'PRIVATE', first_name: 'Max', last_name: 'Muster' } : undefined,
          isError: false,
        },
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
    const deepLink = `/workshop/tyre-storage?plate=W-99&customerId=${CUSTOMER_ID}&season=WINTER&status=ON_VEHICLE&locationId=${LOCATION_ID}&dueFrom=2026-03-01&dueTo=2026-04-01&view=due`
    const { result } = renderHook(() => useTyreStorageListFilterState(), {
      wrapper: createWrapper(deepLink),
    })

    expect(result.current.search).toBe('W-99')
    expect(result.current.customerFilter?.id).toBe(CUSTOMER_ID)
    expect(result.current.season).toBe('WINTER')
    expect(result.current.status).toBe('ON_VEHICLE')
    expect(result.current.locationId).toBe(LOCATION_ID)
    expect(result.current.dueFrom).toBe('2026-03-01')
    expect(result.current.dueTo).toBe('2026-04-01')
    expect(result.current.viewMode).toBe('due')
  })

  // Regression: a hand-edited or stale link sent values the list API rejects (IsEnum / IsUUID / IsDateString -> 400).
  it('falls back to the defaults for filter params the list API would reject', () => {
    const { result } = renderHook(() => useTyreStorageListFilterState(), {
      wrapper: createWrapper(
        '/workshop/tyre-storage?season=SPRING&status=LOST&locationId=loc-1&customerId=cust-1&dueFrom=01.03.2026&dueTo=tomorrow',
      ),
    })

    expect(result.current.season).toBe(TYRE_STORAGE_FILTER_ALL)
    expect(result.current.status).toBe(TYRE_STORAGE_FILTER_ALL)
    expect(result.current.locationId).toBe(TYRE_STORAGE_FILTER_ALL)
    expect(result.current.customerId).toBeUndefined()
    expect(result.current.customerFilter).toBeNull()
    expect(result.current.dueFrom).toBe('')
    expect(result.current.dueTo).toBe('')
  })

  // Regression: a link to a customer that cannot be loaded kept filtering the list by an id the customer field could not show or clear.
  it('drops the customer filter when the linked customer cannot be loaded', () => {
    const { result } = renderHook(() => useTyreStorageListFilterState(), {
      wrapper: createWrapper(`/workshop/tyre-storage?customerId=${MISSING_CUSTOMER_ID}`),
    })

    expect(result.current.customerId).toBeUndefined()
    expect(result.current.customerFilter).toBeNull()
  })
})
