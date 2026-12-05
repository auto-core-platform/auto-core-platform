import { useQuery, type QueryClient } from '@tanstack/react-query'
import { useAuthSession } from './auth-session'
import { fetchJsonWithAuth } from './api-error'
import type { components } from './generated/openapi'
import { isE2EAuthBypassEnabled, isE2ETestTokenAuthEnabled } from '@/lib/runtime-flags'

export type MePermissions = components['schemas']['MePermissionsResponseDto']

/** Permission answers are cached per tenant and member: a switch of either never reads the other's answer. */
export const mePermissionKeys = {
  all: ['me-permissions'] as const,
  member: (tenantId: string | null, memberId: string | null) =>
    [...mePermissionKeys.all, tenantId ?? 'none', memberId ?? 'none'] as const,
}

/** Refetches the permission answer; running fetches are joined, so a burst of 403s refetches once. */
export function refetchMePermissions(queryClient: QueryClient): Promise<void> {
  return queryClient.refetchQueries({ queryKey: mePermissionKeys.all, type: 'active' }, { cancelRefetch: false })
}

/** E2E session: the set of the role, or the set a spec stored under `e2e-permissions-override` (JSON `string[]`). */
async function e2eBypassPermissions(tenantId: string, memberId: string, role: string): Promise<MePermissions> {
  const { ROLE_PERMISSIONS } = await import('@/access/role-permissions')
  const override = window.localStorage.getItem('e2e-permissions-override')
  const permissions = override
    ? (JSON.parse(override) as string[])
    : [...(ROLE_PERMISSIONS[role as keyof typeof ROLE_PERMISSIONS] ?? [])]
  return {
    tenantId,
    memberId,
    permissions,
    uiProfile: role === 'TECH' ? 'MECHANIC' : permissions.length > 0 ? 'STANDARD' : 'NONE',
    permissionsVersion: `e2e-${role}-${permissions.length}`,
  }
}

export function fetchMePermissions(signal?: AbortSignal): Promise<MePermissions> {
  return fetchJsonWithAuth<MePermissions>('/api/me/permissions', 'Failed to fetch permissions', { signal })
}

export function useMePermissionsQuery() {
  const sessionQuery = useAuthSession()
  const session = sessionQuery.data
  const tenantId = session?.activeTenant?.id ?? null
  const memberId = session?.userId ?? null
  const role = session?.activeRole ?? ''

  return useQuery<MePermissions>({
    queryKey: mePermissionKeys.member(tenantId, memberId),
    enabled: Boolean(tenantId && memberId),
    refetchOnReconnect: 'always',
    queryFn: async ({ signal }) => {
      if (isE2EAuthBypassEnabled() && !isE2ETestTokenAuthEnabled()) {
        return e2eBypassPermissions(tenantId ?? '', memberId ?? '', role)
      }
      return fetchMePermissions(signal)
    },
  })
}
