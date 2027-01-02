import { render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { can } from './access'
import { PermissionsSync } from './PermissionsSync'
import { useAccess } from './use-access'

const mocks = vi.hoisted(() => ({ fetchJsonWithAuth: vi.fn(), activeSiteId: 'site-a' as string | null }))

vi.mock('@/api/api-error', () => ({ fetchJsonWithAuth: mocks.fetchJsonWithAuth }))
vi.mock('@/api/auth-session', () => ({
  authSessionKeys: { all: ['auth-session'] },
  useAuthSession: () => ({
    data: { userId: 'user-1', activeTenant: { id: 'tenant-a' }, activeRole: '', activeSiteId: mocks.activeSiteId },
  }),
}))

const answer = (siteId: string, permissions: string[]) => ({
  tenantId: 'tenant-a',
  memberId: 'user-1',
  siteId,
  permissions,
  uiProfile: 'STANDARD',
  permissionsVersion: `p-${siteId}`,
})

function DiscountAction() {
  const access = useAccess()
  return can(access, 'invoice.issue') ? <button type="button">Rabatt</button> : <p>{access.ready ? 'kein Recht' : 'lädt'}</p>
}

function app(client: QueryClient) {
  return (
    <QueryClientProvider client={client}>
      <PermissionsSync />
      <DiscountAction />
    </QueryClientProvider>
  )
}

describe('PermissionsSync', () => {
  beforeEach(() => {
    mocks.activeSiteId = 'site-a'
    mocks.fetchJsonWithAuth
      .mockReset()
      .mockImplementation(async () =>
        answer(mocks.activeSiteId!, mocks.activeSiteId === 'site-a' ? ['invoice.read', 'invoice.issue'] : ['invoice.read']),
      )
  })

  it('asks again and updates the visible actions when the session moves to another site', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } })
    const view = render(app(client))
    expect(await screen.findByRole('button', { name: 'Rabatt' })).toBeInTheDocument()
    expect(mocks.fetchJsonWithAuth).toHaveBeenCalledTimes(1)

    mocks.activeSiteId = 'site-b'
    view.rerender(app(client))

    expect(await screen.findByText('kein Recht')).toBeInTheDocument()
    expect(mocks.fetchJsonWithAuth).toHaveBeenCalledTimes(2)
  })

  it('does not ask again while the answer is for the session site', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } })
    const view = render(app(client))
    await screen.findByRole('button', { name: 'Rabatt' })

    view.rerender(app(client))

    await waitFor(() => expect(mocks.fetchJsonWithAuth).toHaveBeenCalledTimes(1))
  })
})
