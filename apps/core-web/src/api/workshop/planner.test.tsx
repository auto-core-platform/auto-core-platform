import { createElement, type ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '../client'
import { useWorkshopPlanner } from './planner'

vi.mock('../client', () => ({ fetchWithAuth: vi.fn() }))

const fetchMock = vi.mocked(fetchWithAuth)

// A plain object: the body of a real Response does not settle under fake timers.
const plannerResponse = (onlineRequests: unknown[]) =>
  ({ ok: true, json: async () => ({ onlineRequests }) }) as Response

const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

describe('useWorkshopPlanner', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    fetchMock.mockReset()
  })
  afterEach(() => vi.useRealTimers())

  it('WHEN a shown online reservation expires THEN the open planner reads again, drops it and stops polling (AUT-3812)', async () => {
    fetchMock
      .mockResolvedValueOnce(plannerResponse([{ requestId: 'req-1' }]))
      .mockResolvedValue(plannerResponse([]))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client }, children)
    const { result } = renderHook(() => useWorkshopPlanner('2026-12-01', '2026-12-02'), { wrapper })

    await advance(0)
    expect(result.current.data?.onlineRequests).toHaveLength(1)

    await advance(60_010)
    expect(result.current.data?.onlineRequests).toEqual([])
    expect(fetchMock).toHaveBeenCalledTimes(2)

    await advance(120_000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
