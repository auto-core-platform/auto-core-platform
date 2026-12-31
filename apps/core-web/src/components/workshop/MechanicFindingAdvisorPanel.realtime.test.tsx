import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeUiLanguage } from '@/lib/i18n'
import { RealtimeDashboardSyncProvider } from '@/features/realtime/RealtimeDashboardSyncProvider'
import { ENTITY_UPDATED_EVENT } from '@/features/realtime/types'
import type { WorkshopOrder } from '@/api/types'
import { OpenFindingsBanner } from './OpenFindingsBanner'

const mocks = vi.hoisted(() => ({
  fetchWithAuth: vi.fn(),
  socket: { on: vi.fn(), off: vi.fn(), disconnect: vi.fn(), connect: vi.fn(), active: false },
}))

vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('SALES') }
})
vi.mock('socket.io-client', () => ({ io: vi.fn(() => mocks.socket) }))
vi.mock('@/api/client', () => ({
  API_BASE_URL: 'http://127.0.0.1:3000',
  fetchWithAuth: mocks.fetchWithAuth,
}))
vi.mock('@/auth/AuthProvider', () => ({
  useAuth: () => ({
    user: { uid: 'u1', getIdToken: vi.fn().mockResolvedValue('token') },
    signOutUser: vi.fn(),
  }),
}))
vi.mock('@/lib/firebase', () => ({
  firebaseAuth: { currentUser: { getIdToken: vi.fn().mockResolvedValue('token') } },
  firebaseConfigMissing: false,
}))

function finding(id: string, text: string) {
  return {
    proposal_id: id,
    trace_id: `t-${id}`,
    status: 'PENDING',
    workshop_task_id: 'task-1',
    finding_text: text,
    media: [],
    summary: null,
    created_at: '2026-12-17T10:00:00.000Z',
  }
}

function respondWith(findings: ReturnType<typeof finding>[]) {
  mocks.fetchWithAuth.mockResolvedValue({ ok: true, json: async () => ({ data: findings }) })
}

beforeEach(async () => {
  await changeUiLanguage('de')
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Mechanic findings on the order, realtime', () => {
  it('shows a new finding after a WORKSHOP_TASK UPDATED event without a reload', async () => {
    respondWith([finding('p1', 'Bremsscheibe verschlissen')])
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <MemoryRouter>
        <QueryClientProvider client={client}>
          <RealtimeDashboardSyncProvider>
            <OpenFindingsBanner order={{ id: 'order-1', status: 'IN_PROGRESS', tasks: [] } as unknown as WorkshopOrder} />
          </RealtimeDashboardSyncProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    )

    expect(await screen.findByText('Bremsscheibe verschlissen')).toBeInTheDocument()
    expect(screen.queryByText('Ölverlust am Filter')).not.toBeInTheDocument()

    respondWith([finding('p1', 'Bremsscheibe verschlissen'), finding('p2', 'Ölverlust am Filter')])
    await waitFor(() => {
      expect(mocks.socket.on).toHaveBeenCalledWith(ENTITY_UPDATED_EVENT, expect.any(Function))
    })
    const handler = mocks.socket.on.mock.calls.find(([name]) => name === ENTITY_UPDATED_EVENT)?.[1] as (
      payload: unknown,
    ) => void

    await act(async () => {
      handler({
        type: 'WORKSHOP_TASK',
        action: 'UPDATED',
        entityId: 'task-1',
        siteId: 'site-1',
        timestamp: '2026-12-17T10:00:01.000Z',
      })
    })

    expect(await screen.findByText('Ölverlust am Filter')).toBeInTheDocument()
    expect(screen.getByText('Bremsscheibe verschlissen')).toBeInTheDocument()
  })
})
