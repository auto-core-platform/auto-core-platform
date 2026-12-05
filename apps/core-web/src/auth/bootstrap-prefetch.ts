import { useContext, useEffect } from 'react'
import { QueryClientContext, type QueryClient } from '@tanstack/react-query'
import { fetchMePermissions, mePermissionKeys } from '@/api/me-permissions'
import { fetchSavedViews, savedViewKeys } from '@/api/saved-views'
import { fetchMySites, siteKeys } from '@/api/sites'
import { useAuth } from '@/auth/AuthProvider'
import { isE2EAuthBypassEnabled, isE2ETestTokenAuthEnabled } from '@/lib/runtime-flags'

type BootstrapPrefetchInput = {
  queryClient: QueryClient
  userKey: string | null
  tenantId: string | null | undefined
}

/**
 * Fires /api/me/permissions, /api/me/sites and /api/saved-views in parallel with /api/auth/me once auth and tenantId claim exist.
 * Uses the exact React Query keys of AuthenticatedShell and SavedViewsProvider so requests deduplicate (AUT-984).
 */
export function prefetchBootstrapQueries({ queryClient, userKey, tenantId }: BootstrapPrefetchInput): void {
  if (!userKey || !tenantId) {
    return
  }

  void queryClient.prefetchQuery({
    queryKey: siteKeys.me(tenantId),
    queryFn: fetchMySites,
  })

  // The e2e session derives the permission set from its role; a network prefetch would only fail and delay the shell.
  if (!isE2EAuthBypassEnabled() || isE2ETestTokenAuthEnabled()) {
    void queryClient.prefetchQuery({
      queryKey: mePermissionKeys.member(tenantId, userKey),
      queryFn: ({ signal }) => fetchMePermissions(signal),
    })
  }

  void queryClient.prefetchQuery({
    queryKey: savedViewKeys.list(tenantId, userKey),
    queryFn: () => fetchSavedViews(),
  })
}

export function useBootstrapPrefetch(): void {
  const { user, claims, loading } = useAuth()
  const queryClient = useContext(QueryClientContext)
  const userKey = user?.uid ?? user?.email ?? null
  const enabled = Boolean(user) && !loading
  const tenantId = claims?.tenantId

  useEffect(() => {
    if (!enabled || !queryClient) return
    prefetchBootstrapQueries({ queryClient, userKey, tenantId })
  }, [enabled, queryClient, tenantId, userKey])
}
