import { fetchJsonWithAuth } from "./api-error";
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuthSession } from './auth-session'
import type { components } from './generated/openapi'
import { clearLocalSiteSwitch, markLocalSiteSwitch } from './local-site-switch'
import { resetClientContextAndRescope } from '@/auth/context-switch-reset'

export type MeSite = components['schemas']['MeSiteDto']
export type MeSiteSetup = components['schemas']['MeSiteSetupDto']
export type SetActiveSitePayload = components['schemas']['SetActiveSiteDto']
export type ActiveSiteResponse = components['schemas']['ActiveSiteResponseDto']

/** Names-only active site directory entry from GET /api/sites */
export type SiteDirectoryEntry = {
  id: string
  code: string
  name: string
  legalEntityId: string
  legalEntityName?: string
}

export const siteKeys = {
  all: ['sites'] as const,
  /** `tenantId` scopes the list to one tenant's cache entry; without it the key is the prefix that covers all of them. */
  me: (tenantId?: string) => (tenantId ? ([...siteKeys.all, 'me', tenantId] as const) : ([...siteKeys.all, 'me'] as const)),
  directory: () => [...siteKeys.all, 'directory'] as const,
  setup: () => [...siteKeys.all, 'setup'] as const,
}

/**
 * GET /api/me/sites — only activatable sites for the current tenant
 * (ruling 47: Site.is_active AND active SiteMembership AND active TenantMember).
 */
export async function fetchMySites(): Promise<MeSite[]> {
  return fetchJsonWithAuth<MeSite[]>('/api/me/sites', 'Failed to load sites')
}

export function useMySites(enabled = true, tenantId?: string) {
  const { data: authSession } = useAuthSession(undefined, enabled && !tenantId)
  const resolvedTenantId = tenantId ?? authSession?.activeTenant?.id

  return useQuery<MeSite[]>({
    queryKey: siteKeys.me(resolvedTenantId),
    enabled: enabled && Boolean(resolvedTenantId),
    queryFn: fetchMySites,
  });
}

/** GET /api/me/site-setup: only asked when the user has no site (AUT-3224). */
export function useSiteSetup() {
  return useQuery<MeSiteSetup>({
    queryKey: siteKeys.setup(),
    queryFn: () => fetchJsonWithAuth<MeSiteSetup>('/api/me/site-setup', 'Failed to load sites'),
    // Setup happens on other pages; every return here asks again.
    staleTime: 0,
    refetchOnMount: 'always',
  });
}

/**
 * GET /api/sites — active names-only directory for transfer from/to pickers.
 */
export function useSiteDirectory(enabled = true) {
  return useQuery<SiteDirectoryEntry[]>({
    queryKey: siteKeys.directory(),
    enabled,
    queryFn: async () => {
      return fetchJsonWithAuth<SiteDirectoryEntry[]>(
        "/api/sites",
        "Failed to load sites",
      );
    },
  });
}

/**
 * PATCH /api/me/active-site — switches the session site and emits
 * site:context_updated on user_{firebaseUid} for every other tab.
 */
/**
 * `beforeRescope` runs once the switch is saved, before the app is remounted for the new site. A page to open there
 * must be set in this step: the router of the caller is gone once the switch has resolved (AUT-3823).
 */
export function useSetActiveSite(options?: { beforeRescope?: () => void }) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (siteId: string | null) => {
      const payload: SetActiveSitePayload = { siteId }
      markLocalSiteSwitch(siteId)
      return fetchJsonWithAuth<ActiveSiteResponse>(
        "/api/me/active-site",
        "Failed to switch active site",
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
    },
    onError: clearLocalSiteSwitch,
    onSuccess: async () => {
      // Every cached query may belong to the site being left, not only the operational families. The same user
      // keeps saved views, the dashboard layout and the push registration across a site switch.
      options?.beforeRescope?.()
      await resetClientContextAndRescope(queryClient, true)
    },
  });
}
