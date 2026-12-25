import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from './client'
import { useCreateWorkshopOrder, useRegistrationIntakeOrder } from './workshop'
import { workshopKeys } from './workshop/keys'

vi.mock('./client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./client')>()),
  fetchWithAuth: vi.fn(),
}))

const detailKey = workshopKeys.order('wo-1')
const stored = {
  id: 'wo-1',
  status: 'SCHEDULED',
  odometer: null,
  vehicle: { id: 'v-1', plate: 'W-1' },
  tasks: [{ id: 't-1', trackedHours: 2 }],
  approvalLimitCheck: { exceeded: false },
}
const accept = { customerId: 'c-1', vehicleId: 'v-1', odometer: 45000, fuelLevel: 50, scheduledOrderId: 'wo-1' }

function setup() {
  const client = new QueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return { client, wrapper }
}

function answer(body: unknown) {
  vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(body), { status: 201 }))
}

afterEach(() => vi.clearAllMocks())

describe('stored order detail after accepting an appointment (AUT-4465)', () => {
  it('takes the new status from the accept response and keeps what the response does not hold', async () => {
    const { client, wrapper } = setup()
    client.setQueryData(detailKey, stored)
    client.setQueryData(workshopKeys.planner(), [])
    client.setQueryData(workshopKeys.ordersPage(), [])
    answer({ id: 'wo-1', status: 'INTAKE', odometer: 45000, vehicle: { id: 'v-1' }, tasks: [{ id: 't-1' }] })
    const { result } = renderHook(() => useCreateWorkshopOrder(), { wrapper })

    await result.current.mutateAsync(accept)

    expect(client.getQueryData(detailKey)).toMatchObject({ ...stored, status: 'INTAKE', odometer: 45000 })
    expect(client.getQueryState(detailKey)?.isInvalidated).toBe(true)
    // The planner and the order list load the new status too.
    expect(client.getQueryState(workshopKeys.planner())?.isInvalidated).toBe(true)
    expect(client.getQueryState(workshopKeys.ordersPage())?.isInvalidated).toBe(true)
  })

  it('stores no partial detail for an order that was not loaded before', async () => {
    const { client, wrapper } = setup()
    answer({ id: 'wo-1', status: 'INTAKE' })
    const { result } = renderHook(() => useCreateWorkshopOrder(), { wrapper })

    await result.current.mutateAsync(accept)

    expect(client.getQueryData(detailKey)).toBeUndefined()
  })

  it('leaves the stored order planned when accepting fails', async () => {
    const { client, wrapper } = setup()
    client.setQueryData(detailKey, stored)
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response('{}', { status: 409 }))
    const { result } = renderHook(() => useCreateWorkshopOrder(), { wrapper })

    await expect(result.current.mutateAsync(accept)).rejects.toBeTruthy()

    expect(client.getQueryData(detailKey)).toEqual(stored)
  })

  it('drops the stored copy when the registration document accepts and no page shows the order', async () => {
    const { client, wrapper } = setup()
    client.setQueryData(detailKey, stored)
    answer({ workshopOrderId: 'wo-1' })
    const { result } = renderHook(() => useRegistrationIntakeOrder(), { wrapper })

    await result.current.mutateAsync({ id: 'intake-1', scheduledOrderId: 'wo-1' })

    expect(client.getQueryData(detailKey)).toBeUndefined()
  })

  it('loads a shown order again before the registration document accept is done', async () => {
    const { client, wrapper } = setup()
    client.setQueryData(detailKey, stored)
    const reload = vi.fn(async () => ({ ...stored, status: 'INTAKE' }))
    const unsubscribe = new QueryObserver(client, { queryKey: detailKey, queryFn: reload, staleTime: 30_000 }).subscribe(() => {})
    answer({ workshopOrderId: 'wo-1' })
    const { result } = renderHook(() => useRegistrationIntakeOrder(), { wrapper })

    await result.current.mutateAsync({ id: 'intake-1', scheduledOrderId: 'wo-1' })

    expect(client.getQueryData(detailKey)).toMatchObject({ status: 'INTAKE' })
    unsubscribe()
  })
})
