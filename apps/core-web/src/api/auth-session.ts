import { fetchJsonWithAuth } from "./api-error";
import { fetchWithRateLimitRetry } from "./rate-limit-wait";
import { useEffect } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from './generated/openapi'
import { resetClientContextAndRescope } from '@/auth/context-switch-reset'
import { firebaseAuth } from '@/lib/firebase'
import { getE2ETestToken, isE2EAuthBypassEnabled, isE2ETestTokenAuthEnabled } from '@/lib/runtime-flags'
import { resolveE2ETestTokenIdentity } from '@/auth/e2e-test-token-user'
import { isMechanicPath } from '@/lib/shell-paths'
import { reportTenantMoved } from './tenant-write-context'
import { createHttpError } from '@/lib/error-utils'
import { setSessionInspectionContext } from '@/lib/i18n/inspection-wording'
import { TENANT_INACTIVE_CODE } from '@/auth/tenant-inactive-session-error'

export type AuthSession = components['schemas']['AuthSessionResponseDto']
export type AuthSessionTenant = components['schemas']['AuthSessionTenantDto']
export type AuthSessionMembership = components['schemas']['AuthSessionMembershipDto']
export type SwitchTenantPayload = components['schemas']['SwitchTenantDto']
export type EffectiveCapabilities = components['schemas']['EffectiveCapabilitiesDto']

export function selectEffectiveCapabilities(
  session: AuthSession | null | undefined,
): EffectiveCapabilities | null {
  return session?.effectiveCapabilities ?? null
}

export const authSessionKeys = {
  all: ['auth-session'] as const,
  user: (userKey: string | null) => [...authSessionKeys.all, userKey ?? 'anonymous'] as const,
}

const e2eAuthSession: AuthSession = {
  userId: 'e2e-test-user',
  email: 'testauto@auto.core.at',
  activeTenant: {
    id: 'e2e-tenant-id',
    name: 'Auto Core E2E Tenant',
    slug: 'e2e-tenant',
  },
  activeRole: 'ADMIN',
  activeSiteId: 'e2e-site-id',
  memberships: [],
  locale: null,
  effectiveLocale: 'de',
  defaultLocale: 'de',
  formatLocale: 'de-AT',
  effectiveCapabilities: { nova: true, pickerl57a: true, huAu: false, kaufvertragAt: true, willhabenExport: true },
  companyCountryIso: 'AT',
  bankReconciliationEnabled: false,
  dunningEnabled: false,
  tyreQrScanEnabled: false,
  tyrePrepareListEnabled: false,
  tyreStorageReceiptEnabled: false,
  customFieldsEnabled: false,
  onlineBookingEnabled: false,
  publicApiWriteEnabled: false,
  counterCollectiveBillingEnabled: false,
}

function getE2EAuthSession(pathname = window.location.pathname): AuthSession {
  const roleOverride = window.localStorage.getItem('e2e-active-role')
  const validRoles = new Set<AuthSession['activeRole']>([
    'OWNER',
    'ADMIN',
    'TECH',
    'SALES',
    'DEMO',
    'ACCOUNTING',
  ])
  const activeRole =
    roleOverride && validRoles.has(roleOverride as AuthSession['activeRole'])
      ? (roleOverride as AuthSession['activeRole'])
      : isMechanicPath(pathname)
        ? 'TECH'
        : 'ADMIN'

  const siteOverride = window.localStorage.getItem('e2e-active-site-id')?.trim()
  // 'none' is a session without a site (AUT-3224: first sign-in).
  const activeSiteId = siteOverride === 'none' ? null : siteOverride || e2eAuthSession.activeSiteId
  const customFieldsEnabled =
    window.localStorage.getItem('e2e-custom-fields-enabled') === 'true'
  const onlineBookingEnabled =
    window.localStorage.getItem('e2e-online-booking-enabled') === 'true'
  const publicApiWriteEnabled =
    window.localStorage.getItem('e2e-public-api-write-enabled') === 'true'
  const counterCollectiveBillingEnabled =
    window.localStorage.getItem('e2e-counter-collective-billing-enabled') === 'true'
  const bankReconciliationEnabled =
    window.localStorage.getItem('e2e-bank-reconciliation-enabled') === 'true'
  const dunningEnabled = window.localStorage.getItem('e2e-dunning-enabled') === 'true'
  const tyrePrepareListEnabled =
    window.localStorage.getItem('e2e-tyre-prepare-list-enabled') === 'true'

  const tyreQrScanEnabled =
    window.localStorage.getItem('e2e-tyre-qr-scan-enabled') === 'true'

  const tyreStorageReceiptEnabled =
    window.localStorage.getItem('e2e-tyre-storage-receipt-enabled') === 'true'

  const pickerlDisabled =
    window.localStorage.getItem('e2e-pickerl-disabled') === 'true'
  // A German active site: HU/AU instead of §57a (AUT-4309).
  const huAu = window.localStorage.getItem('e2e-hu-au') === 'true'

  // Two memberships, so a tenant-context notice can name the other tenant (AUT-3220).
  const memberships =
    window.localStorage.getItem('e2e-two-tenants') === 'true'
      ? [
          { tenantId: e2eAuthSession.activeTenant.id, tenantName: e2eAuthSession.activeTenant.name, tenantSlug: e2eAuthSession.activeTenant.slug, role: 'ADMIN' as const, isActive: true },
          { tenantId: 'e2e-tenant-two-id', tenantName: 'Autohaus Zwei', tenantSlug: 'e2e-tenant-two', role: 'ADMIN' as const, isActive: true },
        ]
      : e2eAuthSession.memberships

  const platformRole =
    window.localStorage.getItem('e2e-platform-role') === 'SUPER_ADMIN'
      ? ('SUPER_ADMIN' as const)
      : undefined

  // A switch made in "another tab" (AUT-3221): the next session read names the second tenant of `e2e-two-tenants`.
  const activeTenant =
    window.localStorage.getItem('e2e-active-tenant') === 'e2e-tenant-two-id'
      ? { id: 'e2e-tenant-two-id', name: 'Autohaus Zwei', slug: 'e2e-tenant-two' }
      : e2eAuthSession.activeTenant

  return {
    ...e2eAuthSession,
    activeTenant,
    effectiveCapabilities:
      pickerlDisabled || huAu
        ? { nova: true, pickerl57a: false, huAu, kaufvertragAt: true, willhabenExport: true }
        : e2eAuthSession.effectiveCapabilities,
    activeRole,
    memberships,
    platformRole,
    activeSiteId,
    tyreQrScanEnabled,
    tyreStorageReceiptEnabled,
    bankReconciliationEnabled,
    dunningEnabled,
    tyrePrepareListEnabled,
    customFieldsEnabled,
    onlineBookingEnabled,
    publicApiWriteEnabled,
    counterCollectiveBillingEnabled,
  }
}

let e2eTestTokenUid: string | undefined

function getCurrentUserKey(explicitUserKey?: string | null) {
  if (explicitUserKey) {
    return explicitUserKey
  }

  if (isE2ETestTokenAuthEnabled()) {
    return (e2eTestTokenUid ??= resolveE2ETestTokenIdentity(getE2ETestToken()).uid)
  }

  if (isE2EAuthBypassEnabled()) {
    return 'e2e-test-user'
  }

  return (
    firebaseAuth?.currentUser?.uid ?? firebaseAuth?.currentUser?.email ?? null
  );
}

/**
 * AUT-3221: a refetched session that names another tenant must not rename a page that still holds the data of the
 * first one. The cached session stays, and the shell decides how to reload, until the client session is reset.
 */
export function keepShownTenant(shown: AuthSession | undefined, next: AuthSession): AuthSession {
  if (!shown || shown.activeTenant?.id === next.activeTenant?.id) return next
  reportTenantMoved(next.activeTenant.id)
  return shown
}

export function useAuthSession(userKey?: string | null, enabled = true) {
  const queryClient = useQueryClient()
  const resolvedUserKey = getCurrentUserKey(userKey)

  const query = useQuery<AuthSession>({
    queryKey: authSessionKeys.user(resolvedUserKey),
    enabled: enabled && Boolean(resolvedUserKey),
    queryFn: async ({ signal, queryKey }) => {
      const read = async (): Promise<AuthSession> => {
        if (isE2EAuthBypassEnabled() && !isE2ETestTokenAuthEnabled()) {
          if (window.localStorage.getItem('e2e-no-membership') === 'tenant-inactive') {
            // Mirrors GET /api/auth/me for a member whose tenant was deactivated (AUT-1505).
            throw createHttpError(TENANT_INACTIVE_CODE, 401, { code: TENANT_INACTIVE_CODE })
          }
          if (window.localStorage.getItem('e2e-no-membership') === 'true') {
            // Mirrors GET /api/auth/me for a user whose tenant memberships are all inactive.
            throw Object.assign(new Error('No tenant membership found for authenticated user.'), { status: 401 })
          }
          return getE2EAuthSession()
        }

        return fetchJsonWithAuth<AuthSession>(
          "/api/auth/me",
          "Failed to fetch auth session",
          { signal },
          fetchWithRateLimitRetry,
        );
      }
      const next = await read()
      return keepShownTenant(queryClient.getQueryData<AuthSession>(queryKey), next)
    },
  });
  // AUT-4309: the wording of the due dates follows the shown session.
  const capabilities = query.data?.effectiveCapabilities
  useEffect(() => {
    if (capabilities !== undefined) setSessionInspectionContext(capabilities?.huAu ? 'huAu' : undefined)
  }, [capabilities])
  return query
}

/**
 * AUT-3220: makes the tenant a page still shows the active one again after another tab moved on. Unlike
 * {@link useSwitchTenant} nothing is cleared or reloaded, so open forms keep their inputs.
 */
export async function restoreShownTenant(tenantId: string): Promise<void> {
  const payload: SwitchTenantPayload = { tenantId }
  await fetchJsonWithAuth<AuthSession>("/api/auth/switch-tenant", "Failed to switch tenant", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  })
  await firebaseAuth?.currentUser?.getIdToken(true)
}

export function useSwitchTenant() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (tenantId: string) => {
      const payload: SwitchTenantPayload = { tenantId }
      return fetchJsonWithAuth<AuthSession>(
        "/api/auth/switch-tenant",
        "Failed to switch tenant",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
    },
    onSuccess: async () => {
      // Refresh the token before any refetch so every request carries the new tenant claim.
      await firebaseAuth?.currentUser?.getIdToken(true)
      // Nothing cached for the tenant being left may stay rendered while the new session loads. The same user
      // keeps saved views, the dashboard layout and the push registration across a tenant switch.
      await resetClientContextAndRescope(queryClient, true)
    },
  });
}
