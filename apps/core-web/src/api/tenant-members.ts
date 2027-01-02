import { fetchJsonWithAuth } from "./api-error";
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { siteKeys } from './sites'
import { tenantApiKeyKeys } from './api-keys'
import { TENANT_ROLES_KEY } from './tenant-role-key'
import type { components } from './generated/openapi'

export type TenantMemberRole = components['schemas']['TenantMemberRole']
export type TenantMember = components['schemas']['TenantMemberResponseDto']
export type TenantMemberInvite = components['schemas']['TenantMemberInviteResponseDto']
export type TenantMembersListResponse = components['schemas']['TenantMembersListResponseDto']
export type InviteTenantMemberPayload = components['schemas']['InviteTenantMemberDto']
export type TenantMemberSites = components['schemas']['TenantMemberSitesDto']
export type UpdateTenantMemberPayload = components['schemas']['UpdateTenantMemberDto']

export type ListTenantMembersOptions = {
  search?: string
  includeInactive?: boolean
  page?: number
  limit?: number
}

export const tenantMemberKeys = {
  all: ['tenant-members'] as const,
  list: (options?: ListTenantMembersOptions) => [...tenantMemberKeys.all, 'list', options] as const,
  detail: (id: string) => [...tenantMemberKeys.all, 'detail', id] as const,
  sites: (id: string) => [...tenantMemberKeys.all, 'sites', id] as const,
}

function buildListPath(options?: ListTenantMembersOptions) {
  const params = new URLSearchParams()
  if (options?.search) params.append('search', options.search)
  if (options?.includeInactive !== undefined) params.append('includeInactive', String(options.includeInactive))
  if (options?.page !== undefined) params.append('page', String(options.page))
  if (options?.limit !== undefined) params.append('limit', String(options.limit))
  const query = params.toString()
  return query ? `/api/tenant-members?${query}` : '/api/tenant-members'
}

export function useTenantMembers(options?: ListTenantMembersOptions, queryOptions?: { enabled?: boolean }) {
  return useQuery<TenantMembersListResponse>({
    queryKey: tenantMemberKeys.list(options),
    enabled: queryOptions?.enabled ?? true,
    queryFn: async () =>
      fetchJsonWithAuth(buildListPath(options), "Failed to fetch tenant members"),
  });
}

export function useInviteTenantMember() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (payload: InviteTenantMemberPayload) => {
      return fetchJsonWithAuth<TenantMemberInvite>(
        "/api/tenant-members/invite",
        "Failed to invite team member",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: tenantMemberKeys.all })
      queryClient.invalidateQueries({ queryKey: TENANT_ROLES_KEY })
    },
  });
}

export function useUpdateTenantMember() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({
      id,
      data,
    }: {
      id: string;
      data: UpdateTenantMemberPayload;
    }) => {
      return fetchJsonWithAuth<TenantMember>(
        `/api/tenant-members/${id}`,
        "Failed to update tenant member",
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        },
      );
    },
    onSuccess: (membership) => {
      queryClient.invalidateQueries({ queryKey: tenantMemberKeys.all })
      queryClient.invalidateQueries({ queryKey: tenantMemberKeys.detail(membership.id) })
      queryClient.invalidateQueries({ queryKey: TENANT_ROLES_KEY })
      // AUT-3522: the key list marks keys whose creator is deactivated.
      queryClient.invalidateQueries({ queryKey: tenantApiKeyKeys.all })
    },
  });
}

export function useResendTenantMemberInvite() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationKey: [...tenantMemberKeys.all, 'resend-invite'],
    mutationFn: async (id: string) => {
      return fetchJsonWithAuth<TenantMemberInvite>(
        `/api/tenant-members/${id}/resend-invite`,
        "Failed to resend invitation",
        { method: "POST" },
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: tenantMemberKeys.all })
    },
  });
}

export function useTenantMemberSites(id: string | null) {
  return useQuery<TenantMemberSites>({
    queryKey: tenantMemberKeys.sites(id ?? ''),
    enabled: Boolean(id),
    queryFn: async () =>
      fetchJsonWithAuth(`/api/tenant-members/${id}/sites`, "Failed to load member sites"),
  });
}

export function useSetTenantMemberSites() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationKey: [...tenantMemberKeys.all, 'set-sites'],
    mutationFn: async ({ id, siteIds }: { id: string; siteIds: string[] }) => {
      return fetchJsonWithAuth<TenantMemberSites>(
        `/api/tenant-members/${id}/sites`,
        "Failed to update member sites",
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ siteIds }),
        },
      );
    },
    onSuccess: (sites, variables) => {
      queryClient.setQueryData(tenantMemberKeys.sites(variables.id), sites)
      queryClient.invalidateQueries({ queryKey: siteKeys.all })
    },
  });
}
