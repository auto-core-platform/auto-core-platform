import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { tyrePrepareKeys } from '@/api/tyre-prepare'
import { tyreStorageKeys } from '@/api/tyre-storage'
import { accessForRole } from '@/access/test-access'
import { TyrePrepareDashboardWidget } from '@/components/tyre-storage/TyrePrepareDashboardWidget'
import { registerGermanUiForTests } from '@/test/german-ui'
import { RealtimeDashboardSyncProvider } from './RealtimeDashboardSyncProvider'
import { ENTITY_UPDATED_EVENT } from './types'

registerGermanUiForTests()

const mocks = vi.hoisted(() => ({
  fetchWithAuth: vi.fn(),
  socket: { on: vi.fn(), off: vi.fn(), disconnect: vi.fn(), connect: vi.fn(), active: false },
  useAuth: vi.fn(),
  session: { activeSiteId: 'site-1', tyrePrepareListEnabled: true } as { activeSiteId: string; tyrePrepareListEnabled: boolean },
}))

vi.mock('socket.io-client', () => ({ io: vi.fn(() => mocks.socket) }))
vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: mocks.fetchWithAuth }))
vi.mock('@/auth/AuthProvider', () => ({ useAuth: mocks.useAuth }))
vi.mock('@/lib/firebase', () => ({
  firebaseAuth: { currentUser: { getIdToken: vi.fn().mockResolvedValue('token') } },
  firebaseConfigMissing: false,
}))
vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth-session')>()),
  useAuthSession: () => ({ data: mocks.session }),
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('TECH') }))

function list(open: number, total = 3) {
  return new Response(
    JSON.stringify({
      targetDate: '2026-12-07',
      leadWorkingDays: 1,
      state: 'OK',
      items: Array.from({ length: total }, (_, index) => ({
        workshopOrderId: `o-${index}`,
        tyreSetId: `s-${index}`,
        prepared: index >= open,
        worstStatus: index === 0 ? 'URGENT' : 'GOOD',
      })),
    }),
  )
}

function renderWidget() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <RealtimeDashboardSyncProvider>
        <MemoryRouter>
          <TyrePrepareDashboardWidget />
        </MemoryRouter>
      </RealtimeDashboardSyncProvider>
    </QueryClientProvider>,
  )
  return queryClient
}

function handler(eventName: string) {
  return mocks.socket.on.mock.calls.find(([name]) => name === eventName)?.[1] as ((payload: unknown) => void) | undefined
}

function prepareRequests() {
  return mocks.fetchWithAuth.mock.calls.filter(([url]) => String(url).startsWith('/api/tyre-sets/prepare'))
}

beforeEach(() => {
  mocks.session = { activeSiteId: 'site-1', tyrePrepareListEnabled: true }
  mocks.useAuth.mockReturnValue({ user: { uid: 'user-1', getIdToken: vi.fn().mockResolvedValue('token') }, signOutUser: vi.fn() })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('dashboard tyre prepare tile (AUT-1140)', () => {
  it('shows target date, open of total and urgent count with one request', async () => {
    mocks.fetchWithAuth.mockImplementation(async () => list(2))
    renderWidget()

    expect(await screen.findByText('2 / 3 offen')).toBeInTheDocument()
    expect(screen.getByText(/07\.12\.2026/)).toBeInTheDocument()
    expect(screen.getByText('1 dringend')).toBeInTheDocument()
    expect(prepareRequests()).toHaveLength(1)
  })

  it('WHEN another user ticks a set THEN a TYRE_SET entity_updated refetches the tile', async () => {
    mocks.fetchWithAuth.mockImplementationOnce(async () => list(2)).mockImplementation(async () => list(1))
    renderWidget()
    await screen.findByText('2 / 3 offen')
    await waitFor(() => expect(handler(ENTITY_UPDATED_EVENT)).toBeDefined())

    await act(async () => {
      handler(ENTITY_UPDATED_EVENT)?.({ type: 'TYRE_SET', action: 'UPDATED', entityId: 's-1', timestamp: '2026-12-06T10:00:00.000Z' })
    })

    expect(await screen.findByText('1 / 3 offen')).toBeInTheDocument()
  })

  it('WHEN another user ticks a set THEN the list queries are invalidated too', async () => {
    mocks.fetchWithAuth.mockImplementation(async () => list(2))
    const queryClient = renderWidget()
    await screen.findByText('2 / 3 offen')
    await waitFor(() => expect(handler(ENTITY_UPDATED_EVENT)).toBeDefined())
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')

    await act(async () => {
      handler(ENTITY_UPDATED_EVENT)?.({ type: 'TYRE_SET', action: 'UPDATED', entityId: 's-1', timestamp: '2026-12-06T10:00:00.000Z' })
    })

    await waitFor(() => expect(invalidate).toHaveBeenCalledWith(expect.objectContaining({ queryKey: tyrePrepareKeys.all })))
  })

  it('WHEN an order is cancelled or moved THEN a WORKSHOP_ORDER event refetches the tile and list (AUT-4198)', async () => {
    mocks.fetchWithAuth.mockImplementationOnce(async () => list(2)).mockImplementation(async () => list(1))
    renderWidget()
    await screen.findByText('2 / 3 offen')
    await waitFor(() => expect(handler(ENTITY_UPDATED_EVENT)).toBeDefined())

    await act(async () => {
      handler(ENTITY_UPDATED_EVENT)?.({ type: 'WORKSHOP_ORDER', action: 'UPDATED', entityId: 'o-1', timestamp: '2026-12-06T10:00:00.000Z' })
    })

    expect(await screen.findByText('1 / 3 offen')).toBeInTheDocument()
  })

  it('WHEN a set is ticked elsewhere THEN set page, search and list are invalidated (AUT-4198)', async () => {
    mocks.fetchWithAuth.mockImplementation(async () => list(2))
    const queryClient = renderWidget()
    await screen.findByText('2 / 3 offen')
    await waitFor(() => expect(handler(ENTITY_UPDATED_EVENT)).toBeDefined())
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')

    await act(async () => {
      handler(ENTITY_UPDATED_EVENT)?.({ type: 'TYRE_SET', action: 'UPDATED', entityId: 's-1', timestamp: '2026-12-06T10:00:00.000Z' })
    })

    await waitFor(() => expect(invalidate).toHaveBeenCalledWith(expect.objectContaining({ queryKey: tyreStorageKeys.all })))
  })

  it('WHEN the flag is off THEN there is no tile and no request', () => {
    mocks.session = { activeSiteId: 'site-1', tyrePrepareListEnabled: false }
    mocks.fetchWithAuth.mockImplementation(async () => list(2))
    renderWidget()

    expect(screen.queryByText(/Reifen vorbereiten/)).not.toBeInTheDocument()
    expect(prepareRequests()).toHaveLength(0)
  })
})
