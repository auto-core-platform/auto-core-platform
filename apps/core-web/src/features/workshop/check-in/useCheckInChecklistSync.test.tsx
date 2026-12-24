// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCheckInSendTurn } from './check-in-send'
import { useCheckInChecklistSync } from './useCheckInChecklistSync'

const mutateAsync = vi.fn(async () => ({}))
const loadStored = vi.fn()

vi.mock('./check-in-offline-store', () => ({
  loadCheckInChecklistAnswers: (...args: unknown[]) => loadStored(...args),
  saveCheckInChecklistAnswers: vi.fn(),
}))

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))
vi.mock('@/api/workshop-check-in', () => ({
  fetchWorkshopCheckInRecord: vi.fn(),
  workshopCheckInKeys: { record: (id: string) => ['check-in', 'record', id] },
  useWorkshopCheckIn: () => ({ data: { revision: 1, inspection_id: 'insp-1' }, refetch: vi.fn() }),
  useWorkshopCheckInInspection: () => ({ data: undefined, refetch: vi.fn() }),
  useUpdateWorkshopCheckInInspection: () => ({ mutateAsync, isPending: false }),
}))

afterEach(() => {
  vi.restoreAllMocks()
})

describe('useCheckInChecklistSync', () => {
  it('holds answers offline and sends them once, in turn, when the network is back', async () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const turn = createCheckInSendTurn()
    const queryClient = new QueryClient()
    const { result } = renderHook(() => useCheckInChecklistSync({ orderId: 'order-1', turn, scope: null }), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      ),
    })

    await act(() =>
      result.current.save([{ id: 'a', passed: true }], [{ id: 'a', passed: null, notes: null }] as never),
    )
    expect(result.current.answers.a.passed).toBe(true)
    const settled = vi.fn()
    void result.current.settled('a').then(settled)
    await expect(result.current.flush()).resolves.toBe(false)
    expect(settled).not.toHaveBeenCalled()
    expect(mutateAsync).not.toHaveBeenCalled()

    onLine.mockReturnValue(true)
    act(() => {
      window.dispatchEvent(new Event('online'))
    })

    await waitFor(() => expect(result.current.answers).toEqual({}))
    expect(settled).toHaveBeenCalledExactlyOnceWith(true)
    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      orderId: 'order-1',
      expectedRevision: 1,
      items: [{ id: 'a', passed: true }],
    })
    expect(turn.revision(1)).toBe(2)
  })

  it('sends the answers kept on the device after a reload', async () => {
    mutateAsync.mockClear()
    loadStored.mockResolvedValue({
      answers: { a: { passed: true, seen: { passed: null, notes: null } } },
      serverBaseRevision: 1,
    })
    const queryClient = new QueryClient()
    const scope = { userId: 'u', tenantId: 't', siteId: 's', orderId: 'order-1', checkInId: 'c' }
    renderHook(() => useCheckInChecklistSync({ orderId: 'order-1', turn: createCheckInSendTurn(), scope }), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      ),
    })

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
        orderId: 'order-1',
        expectedRevision: 1,
        items: [{ id: 'a', passed: true }],
      }),
    )
    expect(loadStored).toHaveBeenCalledTimes(1)
  })

  it('keeps the answers on a temporary server error and sends them again', async () => {
    mutateAsync.mockClear()
    mutateAsync.mockRejectedValueOnce(Object.assign(new Error('unavailable'), { status: 503 }))
    const queryClient = new QueryClient()
    const { result } = renderHook(
      () => useCheckInChecklistSync({ orderId: 'order-1', turn: createCheckInSendTurn(), scope: null }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
        ),
      },
    )

    await act(() =>
      result.current.save([{ id: 'a', passed: false, notes: 'Riss' }], [{ id: 'a', passed: null, notes: null }] as never),
    )
    expect(result.current.answers.a.notes).toBe('Riss')

    await act(async () => {
      await expect(result.current.flush()).resolves.toBe(true)
    })
    expect(mutateAsync).toHaveBeenCalledTimes(2)
    expect(result.current.answers).toEqual({})
  })
})
