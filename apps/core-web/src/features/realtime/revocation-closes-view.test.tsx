import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { RequirePermission } from '@/access/RequirePermission'
import { useClientSessionGeneration, useClientSessionResetting } from '@/auth/client-session-reset'
import deCommon from '../../../../../locales/de/common.json'
import { RealtimeDashboardSyncProvider } from './RealtimeDashboardSyncProvider'
import { AUTH_CLAIMS_UPDATED_EVENT } from './types'

const mocks = vi.hoisted(() => ({
  socket: { on: vi.fn(), off: vi.fn(), disconnect: vi.fn(), connect: vi.fn(), active: false },
  currentUser: { getIdToken: vi.fn().mockResolvedValue('refreshed-token') },
  user: { uid: 'user-1', email: 'sam@autocore.test', getIdToken: vi.fn().mockResolvedValue('token') },
  permissions: ['purchase.order.receive'] as string[],
}))

vi.mock('socket.io-client', () => ({ io: () => mocks.socket }))
vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000' }))
vi.mock('@/auth/AuthProvider', () => ({ useAuth: () => ({ user: mocks.user, signOutUser: vi.fn() }) }))
vi.mock('@/lib/firebase', () => ({ firebaseAuth: { currentUser: mocks.currentUser }, firebaseConfigMissing: false }))
// The scope handshake of the new session is a network round trip of its own.
vi.mock('@/auth/scope-context-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/auth/scope-context-client')>()),
  rescopeAfterContextSwitch: async () => {},
}))
vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth-session')>()),
  useAuthSession: () => ({ data: { userId: 'user-1', activeTenant: { id: 'tenant-a' }, activeRole: '', activeSiteId: 's' } }),
}))
vi.mock('@/api/api-error', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/api-error')>()),
  fetchJsonWithAuth: async () => ({
    tenantId: 'tenant-a',
    memberId: 'user-1',
    siteId: 's',
    permissions: mocks.permissions,
    uiProfile: 'STANDARD',
    permissionsVersion: `v-${mocks.permissions.length}`,
  }),
}))

/** As `App` does it: a loading screen while the session resets, then a remount under the new generation. */
function Shell() {
  const resetting = useClientSessionResetting()
  const generation = useClientSessionGeneration()
  if (resetting) return <p>loading</p>
  return (
    <RequirePermission key={generation} anyOf={['purchase.order.receive']}>
      <h1>Wareneingang</h1>
    </RequirePermission>
  )
}

afterEach(cleanup)

describe('revocation (AUT-871)', () => {
  it('WHEN the role of a member is revoked on a restricted page THEN the view closes after the WS event', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <RealtimeDashboardSyncProvider>
          <Shell />
        </RealtimeDashboardSyncProvider>
      </QueryClientProvider>,
    )
    expect(await screen.findByRole('heading', { name: 'Wareneingang' })).toBeInTheDocument()
    await waitFor(() => expect(mocks.socket.on).toHaveBeenCalledWith(AUTH_CLAIMS_UPDATED_EVENT, expect.any(Function)))
    const onClaimsUpdated = [...mocks.socket.on.mock.calls].reverse().find((call) => call[0] === AUTH_CLAIMS_UPDATED_EVENT)![1]

    mocks.permissions = []
    await act(async () => {
      onClaimsUpdated({ reason: 'membership-updated', timestamp: new Date().toISOString() })
    })

    expect(await screen.findByText(deCommon.access.none)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Wareneingang' })).not.toBeInTheDocument()
  })
})
