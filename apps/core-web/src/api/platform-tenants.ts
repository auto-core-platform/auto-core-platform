import { fetchJsonWithAuth } from "./api-error";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from './generated/openapi'
import { isE2EAuthBypassEnabled, isE2ETestTokenAuthEnabled } from '@/lib/runtime-flags'

export type PlatformTenant = components['schemas']['PlatformTenantResponseDto']
export type PlatformTenantsListResponse = components['schemas']['PlatformTenantListResponseDto']
export type CreatePlatformTenantPayload = components['schemas']['CreatePlatformTenantDto']
export type InvitePlatformTenantAdminPayload = components['schemas']['InvitePlatformTenantAdminDto']
export type UpdatePlatformTenantPayload = components['schemas']['UpdatePlatformTenantDto']

export type PlatformTenantHistoryEntry = components['schemas']['PlatformTenantHistoryEntryDto']
export type PlatformTenantHistoryResponse = components['schemas']['PlatformTenantHistoryResponseDto']
export type PlatformTenantMember = components['schemas']['PlatformTenantMemberResponseDto']
export type PlatformTenantInvite = components['schemas']['TenantMemberInviteResponseDto']

export type PlatformSession = components['schemas']['PlatformSessionResponseDto']

export type ListPlatformTenantsOptions = {
  search?: string
  includeInactive?: boolean
  onlyInactive?: boolean
  page?: number
  limit?: number
  sortField?: 'name' | 'slug' | 'memberCount' | 'isActive' | 'createdAt'
  sortDirection?: 'asc' | 'desc'
}

export const platformTenantKeys = {
  all: ['platform-tenants'] as const,
  list: (options?: ListPlatformTenantsOptions) => [...platformTenantKeys.all, 'list', options] as const,
  session: () => [...platformTenantKeys.all, 'session'] as const,
  members: (id: string) => [...platformTenantKeys.all, 'members', id] as const,
  detail: (id: string) => [...platformTenantKeys.all, 'detail', id] as const,
  history: (id: string) => [...platformTenantKeys.all, 'history', id] as const,
}

/** Platform history of one tenant: who changed what and when (AUT-1511). */
export function usePlatformTenantHistory(id: string) {
  return useQuery<PlatformTenantHistoryResponse>({
    queryKey: platformTenantKeys.history(id),
    queryFn: ({ signal }) =>
      fetchJsonWithAuth<PlatformTenantHistoryResponse>(
        `/api/platform/tenants/${id}/history`,
        'Failed to fetch tenant history',
        { signal },
      ),
  })
}

function buildTenantListParams(options: ListPlatformTenantsOptions = {}) {
  const { search, sortField, sortDirection = 'asc', ...rest } = options
  const values: Record<string, string | number | boolean | undefined> = {
    ...rest,
    search: search || undefined,
    sortField,
    sortDirection: sortField && sortDirection,
  }
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (value) params.append(key, String(value))
  }
  return params
}

export async function fetchPlatformTenants(options?: ListPlatformTenantsOptions): Promise<PlatformTenantsListResponse> {
  const query = buildTenantListParams(options).toString()
  return fetchJsonWithAuth(
    query ? `/api/platform/tenants?${query}` : "/api/platform/tenants",
    "Failed to fetch tenants",
  );
}

export function usePlatformTenants(options?: ListPlatformTenantsOptions) {
  return useQuery<PlatformTenantsListResponse>({
    queryKey: platformTenantKeys.list(options),
    placeholderData: keepPreviousData,
    queryFn: () => fetchPlatformTenants(options),
  });
}

export function usePlatformTenantMembers(tenantId: string | undefined) {
  return useQuery<PlatformTenantMember[]>({
    queryKey: platformTenantKeys.members(tenantId ?? ''),
    enabled: Boolean(tenantId),
    queryFn: () =>
      fetchJsonWithAuth(`/api/platform/tenants/${tenantId}/members`, 'Failed to fetch tenant members'),
  })
}

export function useCreatePlatformTenant() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (payload: CreatePlatformTenantPayload) => {
      return fetchJsonWithAuth<PlatformTenant>(
        "/api/platform/tenants",
        "Failed to create tenant",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: platformTenantKeys.all })
    },
  });
}

export function useUpdatePlatformTenant() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({
      id,
      data,
    }: {
      id: string;
      data: UpdatePlatformTenantPayload;
    }) => {
      return fetchJsonWithAuth<PlatformTenant>(
        `/api/platform/tenants/${id}`,
        "Failed to update tenant",
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        },
      );
    },
    onSuccess: (tenant) => {
      queryClient.invalidateQueries({ queryKey: platformTenantKeys.all })
      queryClient.invalidateQueries({ queryKey: platformTenantKeys.detail(tenant.id) })
    },
  });
}

export function useInvitePlatformTenantAdmin() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationKey: ['platform-tenants', 'invite-admin'],
    mutationFn: async ({
      id,
      data,
    }: {
      id: string;
      data: InvitePlatformTenantAdminPayload;
    }) => {
      return fetchJsonWithAuth<PlatformTenantInvite>(
        `/api/platform/tenants/${id}/members/invite`,
        "Failed to invite admin",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        },
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: platformTenantKeys.all })
    },
  });
}

export function useResendPlatformTenantInvite() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationKey: ['platform-tenants', 'resend-invite'],
    mutationFn: async ({ id, memberId }: { id: string; memberId: string }) => {
      return fetchJsonWithAuth<PlatformTenantInvite>(
        `/api/platform/tenants/${id}/members/${memberId}/resend-invite`,
        'Failed to resend invitation',
        { method: 'POST' },
      )
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: platformTenantKeys.all })
    },
  })
}

/** Explicit reactivation of a deactivated member; the role stays (AUT-3222). */
export function useReactivatePlatformTenantMember() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationKey: ['platform-tenants', 'reactivate-member'],
    mutationFn: ({ id, memberId }: { id: string; memberId: string }) =>
      fetchJsonWithAuth<components['schemas']['TenantMemberResponseDto']>(
        `/api/platform/tenants/${id}/members/${memberId}/reactivate`,
        'Failed to reactivate member',
        { method: 'POST' },
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: platformTenantKeys.all })
    },
  })
}

/** Platform-level session; works without any active tenant membership (AUT-1504). */
export function usePlatformSession(enabled: boolean) {
  return useQuery<PlatformSession>({
    queryKey: platformTenantKeys.session(),
    enabled,
    retry: false,
    queryFn: async ({ signal }) => {
      if (isE2EAuthBypassEnabled() && !isE2ETestTokenAuthEnabled()) {
        const platformRole = window.localStorage.getItem('e2e-platform-role')
        if (platformRole !== 'SUPER_ADMIN') {
          throw Object.assign(new Error('Forbidden'), { status: 403 })
        }
        return { userId: 'e2e-test-user', email: 'testauto@auto.core.at', platformRole }
      }
      return fetchJsonWithAuth<PlatformSession>('/api/platform/session', 'Failed to fetch platform session', { signal })
    },
  })
}
