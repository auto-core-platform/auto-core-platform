import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { getQueryKeysToInvalidateForEntity } from '@/features/realtime/dashboard-entity-map'
import { fetchWithAuth } from './client'
import { useLeavePlannedOrderList } from './hr'
import { useCreateWorkshopOrder } from './workshop'

vi.mock('./client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./client')>()),
  fetchWithAuth: vi.fn(),
}))

const params = { employeeId: 'emp-1', startOn: '2027-03-01', endOn: '2027-03-05' }

function answer(input: unknown) {
  const body = String(input).includes('/leave/planned-orders') ? { orders: [] } : { id: 'wo-1', status: 'SCHEDULED' }
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }))
}

const plannedOrderCalls = () =>
  vi.mocked(fetchWithAuth).mock.calls.filter(([input]) => String(input).includes('/leave/planned-orders')).length

/** The hint as the open leave dialog holds it, with the app's long stale time. */
async function openHint() {
  vi.mocked(fetchWithAuth).mockImplementation(answer)
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 5 * 60_000 } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const hint = renderHook(() => useLeavePlannedOrderList(params, true), { wrapper })
  await waitFor(() => expect(hint.result.current.isSuccess).toBe(true))
  expect(plannedOrderCalls()).toBe(1)
  return { client, wrapper }
}

afterEach(() => vi.clearAllMocks())

describe('planned-orders hint stays current (AUT-3105)', () => {
  it.each(['WORKSHOP_ORDER', 'WORKSHOP_TASK'] as const)('reloads on a %s realtime event', async (type) => {
    const { client } = await openHint()

    await Promise.all(
      getQueryKeysToInvalidateForEntity({ type, entityId: 'wo-1' }).map((queryKey) => client.invalidateQueries({ queryKey })),
    )

    await waitFor(() => expect(plannedOrderCalls()).toBe(2))
  })

  it('reloads after an order change in this browser', async () => {
    const { wrapper } = await openHint()
    const { result } = renderHook(() => useCreateWorkshopOrder(), { wrapper })

    await result.current.mutateAsync({ customerId: 'c-1', vehicleId: 'v-1', odometer: 1, fuelLevel: 50 })

    await waitFor(() => expect(plannedOrderCalls()).toBe(2))
  })
})
