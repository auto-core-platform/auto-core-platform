import * as React from 'react'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useAccess } from '@/access/use-access'
import { can } from '@/access/access'
import { getVisibleNavGroups, NAV_GROUPS } from '@/components/navigation/nav-config'
import { mePermissionKeys } from './me-permissions'

const mocks = vi.hoisted(() => ({ fetchJsonWithAuth: vi.fn() }))

vi.mock('./api-error', () => ({ fetchJsonWithAuth: mocks.fetchJsonWithAuth }))
vi.mock('./auth-session', () => ({
  useAuthSession: () => ({
    data: { userId: 'user-1', activeTenant: { id: 'tenant-a' }, activeRole: 'SALES' },
  }),
}))

function wrapper(client: QueryClient) {
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
}

const SALES_RESPONSE = {
  tenantId: 'tenant-a',
  memberId: 'user-1',
  permissions: ['customer.read', 'workshop.estimate.read', 'report.workshop_kpi.read', 'credit_note.read'],
  uiProfile: 'STANDARD',
  permissionsVersion: 'p10-abc',
}

describe('useAccess', () => {
  beforeEach(() => {
    mocks.fetchJsonWithAuth.mockReset().mockResolvedValue(SALES_RESPONSE)
  })

  it('loads the set and version of a SALES member and renders only the permitted nav items', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { result } = renderHook(() => useAccess(), { wrapper: wrapper(client) })

    expect(result.current.ready).toBe(false)
    await waitFor(() => expect(result.current.ready).toBe(true))

    expect(mocks.fetchJsonWithAuth).toHaveBeenCalledWith(
      '/api/me/permissions',
      expect.any(String),
      expect.anything(),
    )
    expect(result.current.permissionsVersion).toBe('p10-abc')
    expect(can(result.current, 'customer.read')).toBe(true)
    expect(can(result.current, 'bank_reconciliation.read')).toBe(false)

    const visible = getVisibleNavGroups({ platformRole: null, access: result.current }, NAV_GROUPS)
      .flatMap((group) => group.items.map((item) => item.id))
    expect(visible).toContain('workshop-estimates')
    expect(visible).toContain('credit-notes')
    expect(visible).not.toContain('accounting-export-readiness')
    expect(visible).not.toContain('bank-reconciliation')
  })

  it('caches the answer per tenant and member and does not refetch for later readers', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } })
    const first = renderHook(() => useAccess(), { wrapper: wrapper(client) })
    await waitFor(() => expect(first.result.current.ready).toBe(true))
    const second = renderHook(() => useAccess(), { wrapper: wrapper(client) })

    expect(second.result.current.ready).toBe(true)
    expect(mocks.fetchJsonWithAuth).toHaveBeenCalledTimes(1)
    expect(client.getQueryData(mePermissionKeys.member('tenant-a', 'user-1'))).toEqual(SALES_RESPONSE)
    expect(client.getQueryData(mePermissionKeys.member('tenant-b', 'user-1'))).toBeUndefined()
  })
})
