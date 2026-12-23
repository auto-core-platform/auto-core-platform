import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { useCreateWorkshopCheckIn, useWorkshopCheckIn } from './workshop-check-in'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))

it('keeps the created check-in when a read sent before the create answers "none" afterwards', async () => {
  const reads: Array<(response: Response) => void> = []
  vi.mocked(fetchWithAuth).mockImplementation((_url, init) =>
    init?.method === 'POST'
      ? Promise.resolve(Response.json({ id: 'check-in-1', revision: 1 }, { status: 201 }))
      : new Promise((resolve) => { reads.push(resolve) }),
  )
  const client = new QueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const { result } = renderHook(() => ({ query: useWorkshopCheckIn('order-1'), create: useCreateWorkshopCheckIn() }), { wrapper })
  await act(async () => reads[0](new Response('')))
  await waitFor(() => expect(result.current.query.data).toBeNull())

  await act(async () => {
    void result.current.query.refetch()
    await result.current.create.mutateAsync({ orderId: 'order-1', checkInId: 'check-in-1' })
  })
  await act(async () => reads[1](new Response('')))
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)))

  expect(result.current.query.data).toMatchObject({ id: 'check-in-1' })
})
