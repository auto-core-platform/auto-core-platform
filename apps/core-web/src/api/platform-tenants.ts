import { fetchJsonWithAuth } from "./api-error";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from './generated/openapi'
import { isE2EAuthBypassEnabled, isE2ETestTokenAuthEnabled } from '@/lib/runtime-flags'

export type PlatformTenant = components['schemas']['PlatformTenantResponseDto']
export type PlatformTenantsListResponse = components['schemas']['PlatformTenantListResponseDto']
export type CreatePlatformTenantPayload = components['schemas']['CreatePlatformTenantDto']
export type InvitePlatformTenantAdminPayload = components['schemas']['InvitePlatformTenantAdminDto']
export type UpdatePlatformTenantPayload = components['schemas']['UpdatePlatformTenantDto']

export type PlatformSession = components['schemas']['PlatformSessionResponseDto']

export type ListPlatformTenantsOptions = {
  search?: string
  includeInactive?: boolean
  page?: number
  limit?: number
  sortField?: 'name' | 'slug' | 'memberCount' | 'isActive'
  sortDirection?: 'asc' | 'desc'
}

export const platformTenantKeys = {
  all: ['platform-tenants'] as const,
  list: (options?: ListPlatformTenantsOptions) => [...platformTenantKeys.all, 'list', options] as const,
  session: () => [...platformTenantKeys.all, 'session'] as const,
  detail: (id: string) => [...platformTenantKeys.all, 'detail', id] as const,
}

function buildTenantListParams(options?: ListPlatformTenantsOptions) {
  const params = new URLSearchParams()
  const entries: [string, string | number | boolean | undefined][] = [
    ['search', options?.search || undefined],
    ['includeInactive', options?.includeInactive],
    ['page', options?.page],
    ['limit', options?.limit],
    ['sortField', options?.sortField],
    ['sortDirection', options?.sortField ? (options.sortDirection ?? 'asc') : undefined],
  ]
  for (const [key, value] of entries) {
    if (value !== undefined) params.append(key, String(value))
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
      return fetchJsonWithAuth<components['schemas']['TenantMemberResponseDto']>(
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
