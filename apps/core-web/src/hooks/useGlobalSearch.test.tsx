import { act, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useGlobalSearch } from './useGlobalSearch'
import * as clientApi from '@/api/client'
import type { SearchGroup } from '@/api/search'

vi.mock('@/api/client', () => ({
  fetchWithAuth: vi.fn(),
}))

const customerGroup: SearchGroup = {
  type: 'customer',
  results: [
    { type: 'customer', id: 'c-1', title: 'Erika Musterfrau', subtitle: null, href: '/customers/c-1', score: 1 },
  ],
}
const SEARCH_PATH = '/api/search/stream'
const SCOPE = 'tenant-a/site-a/ADMIN'

function createWrapper() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
}

const mockFetch = () => vi.mocked(clientApi.fetchWithAuth)
const toLine = (group: SearchGroup) => `${JSON.stringify(group)}\n`
const respond = (groups: SearchGroup[] = [customerGroup]) =>
  mockFetch().mockImplementation(async () => new Response(groups.map(toLine).join('')))
const sentQueries = () => mockFetch().mock.calls.map(([, init]) => JSON.parse(String(init?.body)) as object)
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

async function settleDebounce() {
  await advance(300)
  await advance(20)
}

function prepareStream() {
  let writer: ReadableStreamDefaultController<Uint8Array>
  const stream = new ReadableStream<Uint8Array>({ start: (controller) => { writer = controller } })
  mockFetch().mockResolvedValueOnce(new Response(stream))
  return {
    send: (group: SearchGroup) => writer.enqueue(new TextEncoder().encode(toLine(group))),
    close: () => writer.close(),
  }
}

describe('useGlobalSearch', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mockFetch().mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('sends no request for an empty input', async () => {
    const { result } = renderHook(() => useGlobalSearch('', SCOPE), { wrapper: createWrapper() })
    await advance(1000)

    expect(mockFetch()).not.toHaveBeenCalled()
    expect(result.current).toMatchObject({ groups: [], isLoading: false, error: null })
  })

  it('shows loading only after typing W-1130QA has debounced and the request is in flight', async () => {
    const stream = prepareStream()
    const { result, rerender } = renderHook(({ input }) => useGlobalSearch(input, SCOPE), {
      wrapper: createWrapper(),
      initialProps: { input: '' },
    })

    for (const [index] of [...'W-1130QA'].entries()) {
      rerender({ input: 'W-1130QA'.slice(0, index + 1) })
      await advance(index === 7 ? 299 : 50)
      expect(result.current.isLoading).toBe(false)
    }
    expect(mockFetch()).not.toHaveBeenCalled()

    await advance(1)
    expect(result.current.isLoading).toBe(true)
    expect(mockFetch()).toHaveBeenCalledWith(SEARCH_PATH, expect.objectContaining({ method: 'POST' }))
    expect(sentQueries()).toEqual([{ q: 'W-1130QA', lang: 'de' }])

    stream.send(customerGroup)
    await advance(50)
    expect(result.current.groups).toEqual([customerGroup])
    expect(result.current.isLoading).toBe(false)
    stream.close()
  })

  it('debounces again after returning to an earlier search string', async () => {
    respond()
    const { rerender } = renderHook(({ input }) => useGlobalSearch(input, SCOPE), {
      wrapper: createWrapper(),
      initialProps: { input: 'mu' },
    })
    await settleDebounce()
    mockFetch().mockClear()

    rerender({ input: 'mus' })
    await advance(50)
    rerender({ input: 'mu' })
    await advance(299)

    expect(sentQueries()).toEqual([])
  })

  it('keeps the previous result through typing and the next pending request', async () => {
    respond()
    const { result, rerender } = renderHook(({ input }) => useGlobalSearch(input, SCOPE), {
      wrapper: createWrapper(),
      initialProps: { input: 'muster' },
    })
    await settleDebounce()
    expect(result.current.groups).toEqual([customerGroup])

    const stream = prepareStream()
    rerender({ input: 'werkstatt' })
    expect(result.current.groups).toEqual([customerGroup])
    await settleDebounce()
    stream.send({ type: 'customer', results: [] })
    const failed: SearchGroup = { type: 'vehicle', results: [], error: 'unavailable' }
    stream.send(failed)
    await advance(20)
    expect(result.current.groups).toEqual([customerGroup])

    stream.close()
    await advance(20)
    expect(result.current.groups).toEqual([failed])
  })

  it('drops previous results immediately when the search scope changes', async () => {
    respond()
    const { result, rerender } = renderHook(({ scope }) => useGlobalSearch('muster', scope), {
      wrapper: createWrapper(),
      initialProps: { scope: SCOPE },
    })
    await settleDebounce()
    expect(result.current.groups).toEqual([customerGroup])

    const stream = prepareStream()
    rerender({ scope: 'tenant-b/site-b/ADMIN' })
    expect(result.current.groups).toEqual([])
    stream.close()
  })

  it('does not search below the backend minimum length, but searches a single digit', async () => {
    respond()
    const { rerender } = renderHook(({ input }) => useGlobalSearch(input, SCOPE), {
      wrapper: createWrapper(),
      initialProps: { input: 'a' },
    })
    await advance(400)
    expect(mockFetch()).not.toHaveBeenCalled()

    rerender({ input: '7' })
    await advance(400)
    expect(sentQueries()).toEqual([{ q: '7', lang: 'de' }])
  })

  it('turns a prefix into the types parameter and strips it from q', async () => {
    respond()
    renderHook(() => useGlobalSearch('fz: W-123', SCOPE), { wrapper: createWrapper() })
    await advance(400)

    expect(sentQueries()).toEqual([{ q: 'W-123', types: 'vehicle,stock_vehicle', lang: 'de' }])
  })

  it('does not search when only a prefix is typed', async () => {
    respond()
    renderHook(() => useGlobalSearch('k:', SCOPE), { wrapper: createWrapper() })
    await advance(400)

    expect(mockFetch()).not.toHaveBeenCalled()
  })

  it('aborts the stale request when the input changes', async () => {
    const signals: AbortSignal[] = []
    mockFetch().mockImplementation(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal as AbortSignal
          signals.push(signal)
          signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
        }),
    )
    const { rerender } = renderHook(({ input }) => useGlobalSearch(input, SCOPE), {
      wrapper: createWrapper(),
      initialProps: { input: 'mu' },
    })
    await advance(300)
    expect(signals).toHaveLength(1)

    rerender({ input: 'mus' })
    expect(signals[0].aborted).toBe(true)
    await advance(300)

    expect(signals).toHaveLength(2)
    expect(signals[0].aborted).toBe(true)
    expect(signals[1].aborted).toBe(false)
  })

  it('reports a failed request as an error with no groups', async () => {
    mockFetch().mockResolvedValue(new Response('{}', { status: 500 }))
    const { result } = renderHook(() => useGlobalSearch('mu', SCOPE), { wrapper: createWrapper() })
    await settleDebounce()

    expect(result.current.error).toBeInstanceOf(Error)
    expect(result.current.groups).toEqual([])
  })

  it('keeps the groups of a group that failed next to the others', async () => {
    respond([{ type: 'vehicle', results: [], error: 'unavailable' }, customerGroup])
    const { result } = renderHook(() => useGlobalSearch('mu', SCOPE), { wrapper: createWrapper() })
    await settleDebounce()

    expect(result.current.groups.map((group) => group.type)).toEqual(['vehicle', 'customer'])
    expect(result.current.error).toBeNull()
  })
})
