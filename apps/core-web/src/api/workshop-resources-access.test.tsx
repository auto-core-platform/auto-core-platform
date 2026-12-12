import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { Access } from '@/access/access'
import { toAccess } from '@/access/access'
import { ROLE_PERMISSIONS } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'

const mocks = vi.hoisted(() => ({ access: null as unknown as Access, fetch: vi.fn() }))

vi.mock('@/access/use-access', () => ({ useAccess: () => mocks.access }))
vi.mock('./client', () => ({ fetchWithAuth: mocks.fetch }))

import { useWorkshopResources } from './workshop'

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

// Holds workshop.board.read, so only the mechanic-profile guard can disable the query (AUT-1496).
const mechanicWithBoardRead = toAccess({
  permissions: [...ROLE_PERMISSIONS.TECH, 'workshop.board.read'],
  uiProfile: 'MECHANIC',
  permissionsVersion: 'test-mechanic-board-read',
})

describe('useWorkshopResources (AUT-1854, AUT-1496)', () => {
  beforeEach(() => {
    mocks.fetch.mockReset()
    mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ mechanics: [], bays: [] }) })
  })

  it.each([
    ['ACCOUNTING', () => accessForRole('ACCOUNTING')],
    ['TECH', () => accessForRole('TECH')],
    ['a mechanic profile holding workshop.board.read', () => mechanicWithBoardRead],
  ])('sends no /workshop/resources request for %s', async (_name, access) => {
    mocks.access = access()
    const { result } = renderHook(() => useWorkshopResources(), { wrapper })
    expect(result.current.data).toBeUndefined()
    expect(result.current.fetchStatus).toBe('idle')
    expect(mocks.fetch).not.toHaveBeenCalled()
  })

  it.each(['SALES', 'ADMIN'] as const)('requests resources for %s', async (role) => {
    mocks.access = accessForRole(role)
    const { result } = renderHook(() => useWorkshopResources(), { wrapper })
    await waitFor(() => expect(result.current.data).toEqual({ mechanics: [], bays: [] }))
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
  })
})
