import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { Access } from '@/access/access'
import { accessForRole } from '@/access/test-access'

const mocks = vi.hoisted(() => ({ access: null as unknown as Access, fetch: vi.fn() }))

vi.mock('@/access/use-access', () => ({ useAccess: () => mocks.access }))
vi.mock('./client', () => ({ fetchWithAuth: mocks.fetch }))

import { useWorkshopResources } from './workshop'

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

describe('useWorkshopResources (AUT-1854)', () => {
  beforeEach(() => {
    mocks.fetch.mockReset()
    mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ mechanics: [], bays: [] }) })
  })

  it('sends no /workshop/resources request for ACCOUNTING', async () => {
    mocks.access = accessForRole('ACCOUNTING')
    const { result } = renderHook(() => useWorkshopResources(), { wrapper })
    expect(result.current.data).toBeUndefined()
    expect(result.current.fetchStatus).toBe('idle')
    expect(mocks.fetch).not.toHaveBeenCalled()
  })

  it('requests resources for SALES', async () => {
    mocks.access = accessForRole('SALES')
    const { result } = renderHook(() => useWorkshopResources(), { wrapper })
    await waitFor(() => expect(result.current.data).toEqual({ mechanics: [], bays: [] }))
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
  })

  it('sends no /workshop/resources request for TECH in mechanic mode (AUT-1496)', async () => {
    mocks.access = accessForRole('TECH')
    const { result } = renderHook(() => useWorkshopResources(), { wrapper })
    expect(result.current.fetchStatus).toBe('idle')
    expect(mocks.fetch).not.toHaveBeenCalled()
  })

  it('still requests resources for ADMIN (AUT-1496)', async () => {
    mocks.access = accessForRole('ADMIN')
    const { result } = renderHook(() => useWorkshopResources(), { wrapper })
    await waitFor(() => expect(result.current.data).toEqual({ mechanics: [], bays: [] }))
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
  })
})
