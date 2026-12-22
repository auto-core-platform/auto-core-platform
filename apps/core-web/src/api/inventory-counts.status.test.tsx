import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from './client'
import { inventoryCountKeys, useReadInventoryCountStatus } from './inventory-counts'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

const cached = { id: 'count-1', status: 'COMPLETED' }

function setup() {
  const queryClient = new QueryClient()
  queryClient.setQueryData(inventoryCountKeys.detail('count-1'), cached)
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  const { result } = renderHook(() => useReadInventoryCountStatus('count-1'), { wrapper })
  return { read: result.current, detail: () => queryClient.getQueryData(inventoryCountKeys.detail('count-1')) }
}

describe('useReadInventoryCountStatus', () => {
  beforeEach(() => {
    vi.mocked(fetchWithAuth).mockReset()
  })
  afterEach(() => onlineManager.setOnline(true))

  it('WHEN the read succeeds THEN returns the status and writes the count into the detail cache', async () => {
    const posted = { id: 'count-1', status: 'POSTED' }
    vi.mocked(fetchWithAuth).mockResolvedValue({ ok: true, json: () => Promise.resolve(posted) } as Response)
    const { read, detail } = setup()

    await expect(read()).resolves.toBe('POSTED')
    expect(detail()).toEqual(posted)
  })

  it.each([
    { label: 'the request fails', reply: () => Promise.reject(new TypeError('Failed to fetch')) },
    { label: 'the server answers 500', reply: () => Promise.resolve({ ok: false, status: 500 } as Response) },
  ])('WHEN $label while the browser reports offline THEN settles with undefined and keeps the cached count', async ({ reply }) => {
    onlineManager.setOnline(false)
    vi.mocked(fetchWithAuth).mockImplementation(reply)
    const { read, detail } = setup()

    await expect(read()).resolves.toBeUndefined()
    expect(detail()).toEqual(cached)
  })
})
