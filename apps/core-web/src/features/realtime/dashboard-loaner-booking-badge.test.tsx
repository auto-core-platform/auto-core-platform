import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { useWorkshopOrder } from '@/api/workshop'
import { OrderFactsBar } from '@/pages/workshop/components/OrderHeader'
import { registerGermanUiForTests } from '@/test/german-ui'
import { RealtimeDashboardSyncProvider } from './RealtimeDashboardSyncProvider'
import { ENTITY_UPDATED_EVENT } from './types'

registerGermanUiForTests()

const mocks = vi.hoisted(() => ({
  fetchWithAuth: vi.fn(),
  socket: { on: vi.fn(), off: vi.fn(), disconnect: vi.fn(), connect: vi.fn(), active: false },
  useAuth: vi.fn(),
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
  useAuthSession: () => ({ data: { activeSiteId: 'site-1' } }),
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('TECH') }))

function order(status: 'RESERVED' | 'HANDED_OVER') {
  return new Response(
    JSON.stringify({
      id: 'o1',
      status: 'IN_PROGRESS',
      loanerBooking: {
        id: 'lb1',
        status,
        plannedFrom: '2026-12-15T08:00:00.000Z',
        plannedTo: '2026-12-16T17:00:00.000Z',
        loanerVehicleId: 'lv1',
        displayName: 'VW Polo',
        vehiclePlate: 'W-ERS 12',
      },
    }),
  )
}

function OrderFacts() {
  const { data } = useWorkshopOrder('o1')
  return data ? <OrderFactsBar order={data} /> : null
}

function handler(eventName: string) {
  return mocks.socket.on.mock.calls.find(([name]) => name === eventName)?.[1] as ((payload: unknown) => void) | undefined
}

beforeEach(() => {
  mocks.useAuth.mockReturnValue({ user: { uid: 'user-1', getIdToken: vi.fn().mockResolvedValue('token') }, signOutUser: vi.fn() })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('order loaner badge via realtime (AUT-2524, AUT-2508)', () => {
  // Mocked e2e runs with realtime off, so this is the cross-user check: no local mutation, only the socket event.
  it('WHEN a second user hands the loaner over THEN the facts bar badge flips from Reserviert to Übergeben', async () => {
    let handedOver = false
    mocks.fetchWithAuth.mockImplementation(async (url: string) =>
      String(url).endsWith('/orders/o1') ? order(handedOver ? 'HANDED_OVER' : 'RESERVED') : new Response('{}', { status: 404 }),
    )
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <RealtimeDashboardSyncProvider>
          <MemoryRouter>
            <OrderFacts />
          </MemoryRouter>
        </RealtimeDashboardSyncProvider>
      </QueryClientProvider>,
    )
    const fact = await screen.findByTestId('order-loaner-fact')
    expect(fact).toHaveTextContent('Reserviert')
    await waitFor(() => expect(handler(ENTITY_UPDATED_EVENT)).toBeDefined())

    handedOver = true
    await act(async () => {
      handler(ENTITY_UPDATED_EVENT)?.({ type: 'LOANER_BOOKING', action: 'UPDATED', entityId: 'lb1', timestamp: '2026-12-16T10:00:00.000Z' })
    })

    await waitFor(() => expect(screen.getByTestId('order-loaner-fact')).toHaveTextContent('Übergeben'))
    expect(screen.getByTestId('order-loaner-fact')).not.toHaveTextContent('Reserviert')
  })
})
