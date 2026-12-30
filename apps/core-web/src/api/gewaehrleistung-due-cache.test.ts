import { QueryClient, QueryClientProvider, QueryObserver, type UseMutationResult } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from './client'
import { useAcceptBookingRequest } from './online-booking'
import { tyrePrepareKeys } from './tyre-prepare'
import { vehicleGewaehrleistungKeys } from './vehicle-stock'
import { dropGewaehrleistungDueLists, useAbortWorkshopOrder, useCancelWorkshopOrder, useCreateWorkshopOrder, useUpdateWorkshopOrder } from './workshop'

vi.mock('./client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./client')>()),
  fetchWithAuth: vi.fn(),
}))

const hidden = vehicleGewaehrleistungKeys.cursorList({ followUpStand: 'ACTIVE' })

afterEach(() => vi.clearAllMocks())

describe('dropGewaehrleistungDueLists (AUT-3663)', () => {
  it('drops lists that are not on screen and only marks a visible one outdated', () => {
    const client = new QueryClient()
    const shown = vehicleGewaehrleistungKeys.cursorList({ followUpStand: 'DONE' })
    client.setQueryData(hidden, { pages: [], pageParams: [] })
    client.setQueryData(shown, { pages: [], pageParams: [] })
    const unsubscribe = new QueryObserver(client, { queryKey: shown, staleTime: 'static' }).subscribe(() => {})

    dropGewaehrleistungDueLists(client)

    expect(client.getQueryData(hidden)).toBeUndefined()
    expect(client.getQueryState(shown)?.isInvalidated).toBe(true)
    unsubscribe()
  })

  it.each([
    ['booking an order', useCreateWorkshopOrder, { customerId: 'c-1', vehicleId: 'v-1', odometer: 0, fuelLevel: 50 }],
    ['moving an order', useUpdateWorkshopOrder, { id: 'wo-1', scheduledStartAt: '2030-01-01T09:00:00.000Z' }],
    ['cancelling an order', useCancelWorkshopOrder, 'wo-1'],
    ['accepting an online booking', useAcceptBookingRequest, { id: 'req-1' }],
  ])('%s drops the cached warranty list', async (_case, useHook, variables) => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify({ id: 'wo-1' }), { status: 200 }))
    const client = new QueryClient()
    client.setQueryData(hidden, { pages: [], pageParams: [] })
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children)
    const { result } = renderHook(useHook as () => UseMutationResult<unknown, Error, unknown>, { wrapper })

    await result.current.mutateAsync(variables)

    expect(client.getQueryData(hidden)).toBeUndefined()
  })
})

describe('tyre prepare list after an order change (AUT-4198)', () => {
  it.each([
    ['cancelling', useCancelWorkshopOrder, { id: 'wo-1', reason: 'CUSTOMER_REQUEST' }],
    ['stopping', useAbortWorkshopOrder, { id: 'wo-1', reason: 'CUSTOMER_REQUEST' }],
    ['moving', useUpdateWorkshopOrder, { id: 'wo-1', scheduledStartAt: '2030-01-01T09:00:00.000Z' }],
  ])('WHEN %s an order THEN the cached list is outdated', async (_case, useHook, variables) => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify({ id: 'wo-1' }), { status: 200 }))
    const client = new QueryClient()
    client.setQueryData(tyrePrepareKeys.list('site-1', undefined), { items: [], returns: [] })
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children)
    const { result } = renderHook(useHook as () => UseMutationResult<unknown, Error, unknown>, { wrapper })

    await result.current.mutateAsync(variables)

    expect(client.getQueryState(tyrePrepareKeys.list('site-1', undefined))?.isInvalidated).toBe(true)
  })
})
