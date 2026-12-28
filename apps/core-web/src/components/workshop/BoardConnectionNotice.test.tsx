import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { useBoardActive, useUpdateWorkshopOrder, useUpdateWorkshopTask, workshopKeys } from '@/api/workshop'
import { REALTIME_OFFLINE_AFTER_MS, trackRealtimeConnection } from '@/features/realtime/realtime-connection'
import { registerGermanUiForTests } from '@/test/german-ui'
import { BoardConnectionNotice } from './BoardConnectionNotice'

registerGermanUiForTests()

vi.mock('@/api/client', () => ({ API_BASE_URL: '', fetchWithAuth: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => ({}) }))

function fakeSocket() {
  const listeners = new Map<string, () => void>()
  const socket = {
    on: (event: string, listener: () => void) => listeners.set(event, listener),
    off: (event: string) => listeners.delete(event),
  }
  return { socket, emit: (event: 'connect' | 'disconnect') => act(() => listeners.get(event)?.()) }
}

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

let stopTracking: () => void
let live: ReturnType<typeof fakeSocket>

beforeEach(() => {
  vi.useFakeTimers()
  // 09:11 in Vienna (winter time).
  vi.setSystemTime(new Date('2026-01-15T08:11:00.000Z'))
  live = fakeSocket()
  stopTracking = trackRealtimeConnection(live.socket)
  // The gap starts anew for every test.
  live.emit('connect')
  live.emit('disconnect')
  vi.mocked(fetchWithAuth).mockImplementation(async () => new Response(JSON.stringify({ data: [] })))
})

afterEach(() => {
  act(() => stopTracking())
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('BoardConnectionNotice (AUT-3760)', () => {
  it('WHEN the connection stays away THEN it names the time of the shown board, and goes again with a reload once it is back', async () => {
    const onReconnect = vi.fn()
    render(<BoardConnectionNotice loadedAt={Date.now()} onReconnect={onReconnect} />)

    await advance(REALTIME_OFFLINE_AFTER_MS - 1)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    await advance(1)
    expect(screen.getByRole('status')).toHaveTextContent('Stand 09:11, Verbindung unterbrochen')
    expect(onReconnect).not.toHaveBeenCalled()

    live.emit('connect')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(onReconnect).toHaveBeenCalledTimes(1)

    live.emit('disconnect')
    await advance(REALTIME_OFFLINE_AFTER_MS)
    expect(screen.getByRole('status')).toBeInTheDocument()
  })

  it('WHEN the page is opened during an outage THEN the notice is there at once', async () => {
    const first = render(<BoardConnectionNotice loadedAt={Date.now()} onReconnect={vi.fn()} />)
    await advance(REALTIME_OFFLINE_AFTER_MS)
    first.unmount()

    render(<BoardConnectionNotice loadedAt={Date.now()} onReconnect={vi.fn()} />)

    expect(screen.getByRole('status')).toBeInTheDocument()
  })

  it('WHEN the connection drops only briefly THEN no notice appears and nothing is reloaded', async () => {
    const onReconnect = vi.fn()
    live.emit('connect')
    render(<BoardConnectionNotice loadedAt={Date.now()} onReconnect={onReconnect} />)

    live.emit('disconnect')
    await advance(REALTIME_OFFLINE_AFTER_MS - 1)
    live.emit('connect')
    await advance(REALTIME_OFFLINE_AFTER_MS)

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(onReconnect).not.toHaveBeenCalled()
  })

  it('WHEN no board is loaded THEN there is no time to name and no notice', async () => {
    render(<BoardConnectionNotice loadedAt={0} onReconnect={vi.fn()} />)
    await advance(REALTIME_OFFLINE_AFTER_MS)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})

function setupQueries() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5 * 60_000 } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  return { queryClient, wrapper }
}

const boardFetches = () =>
  vi.mocked(fetchWithAuth).mock.calls.filter(([url]) => String(url).includes('/board/active')).length

describe('useBoardActive freshness (AUT-3760)', () => {
  it('WHEN there is no live connection THEN the board is asked again every minute, and not once it is connected', async () => {
    const { wrapper } = setupQueries()
    renderHook(() => useBoardActive(), { wrapper })
    await advance(0)
    expect(boardFetches()).toBe(1)

    await advance(60_000)
    expect(boardFetches()).toBe(2)

    live.emit('connect')
    await advance(3 * 60_000)
    expect(boardFetches()).toBe(2)

    live.emit('disconnect')
    await advance(60_000)
    expect(boardFetches()).toBe(3)
  })

  it('WHEN the board is opened again within the fresh time THEN it asks anew, also with a live connection', async () => {
    live.emit('connect')
    const { wrapper } = setupQueries()
    const first = renderHook(() => useBoardActive(), { wrapper })
    await advance(0)
    first.unmount()

    renderHook(() => useBoardActive(), { wrapper })
    await advance(0)

    expect(boardFetches()).toBe(2)
  })

  it.each([
    ['an order change (mechanic, appointment)', useUpdateWorkshopOrder, { id: 'o1', mechanicId: 'm1' }],
    ['finishing the last task', useUpdateWorkshopTask, { orderId: 'o1', taskId: 't1', status: 'DONE' as const }],
  ])('WHEN %s is saved THEN the cached board is marked outdated', async (_name, useSave, variables) => {
    const { queryClient, wrapper } = setupQueries()
    queryClient.setQueryData(workshopKeys.boardActive(), { data: [] })
    vi.mocked(fetchWithAuth).mockImplementation(async () => new Response(JSON.stringify({ id: 'o1', tasks: [] })))
    const { result } = renderHook(() => useSave(), { wrapper })

    await act(() => result.current.mutateAsync(variables as never))

    expect(queryClient.getQueryState(workshopKeys.boardActive())?.isInvalidated).toBe(true)
  })
})
