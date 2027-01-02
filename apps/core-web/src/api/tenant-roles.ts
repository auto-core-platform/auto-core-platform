import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { fetchJsonWithAuth } from './api-error'
import { tenantMemberKeys } from './tenant-members'
import { TENANT_ROLES_KEY } from './tenant-role-key'
import type { components } from './generated/openapi'

export type TenantRole = components['schemas']['TenantRoleResponseDto']
export type TenantRoleMember = components['schemas']['TenantRoleMemberDto']
export type RoleTemplate = components['schemas']['RoleTemplateDto']
export type RoleTemplateKey = RoleTemplate['key']
export type MemberRoles = components['schemas']['MemberRolesResponseDto']
export type MemberRolesPreview = components['schemas']['MemberRolesPreviewResponseDto']
export type PermissionSet = components['schemas']['MemberPermissionSetDto']
export type RoleAssignment = components['schemas']['MemberRoleAssignmentDto']
export type PreviewAssignment = components['schemas']['PreviewRoleAssignmentDto']

export const tenantRoleKeys = {
  all: TENANT_ROLES_KEY,
  list: () => [...tenantRoleKeys.all, 'list'] as const,
  members: (id: string) => [...tenantRoleKeys.all, 'members', id] as const,
  templates: () => [...tenantRoleKeys.all, 'templates'] as const,
}

const memberRoleKeys = {
  roles: (id: string) => [...tenantMemberKeys.all, 'roles', id] as const,
  preview: (id: string, assignments: readonly PreviewAssignment[]) =>
    [...tenantMemberKeys.all, 'roles-preview', id, assignments] as const,
}

const jsonBody = (body: unknown) => ({
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

/** Every active role: the API pages at 100, and search and sort work on the whole list. */
async function fetchAllRoles(): Promise<TenantRole[]> {
  const roles: TenantRole[] = []
  for (let page = 1; ; page += 1) {
    const response = await fetchJsonWithAuth<components['schemas']['TenantRolesListResponseDto']>(
      `/api/tenant-roles?limit=100&page=${page}`,
      'Failed to load roles',
    )
    roles.push(...response.data)
    if (page >= response.meta.totalPages) return roles
  }
}

export function useTenantRoles(enabled: boolean) {
  return useQuery<TenantRole[]>({ queryKey: tenantRoleKeys.list(), enabled, queryFn: fetchAllRoles })
}

/** The ready-made roles a new role can be copied from. */
export function useRoleTemplates(enabled: boolean) {
  return useQuery<RoleTemplate[]>({
    queryKey: tenantRoleKeys.templates(),
    enabled,
    queryFn: async () => {
      const response = await fetchJsonWithAuth<components['schemas']['RoleTemplatesResponseDto']>(
        '/api/tenant-roles/templates',
        'Failed to load role templates',
      )
      return response.data
    },
  })
}

/** Who holds the role right now: read when a save is about to change their rights. */
export function fetchRoleMembers(queryClient: QueryClient, id: string): Promise<TenantRoleMember[]> {
  return queryClient.fetchQuery({
    queryKey: tenantRoleKeys.members(id),
    staleTime: 0,
    queryFn: async () => {
      const response = await fetchJsonWithAuth<components['schemas']['TenantRoleMembersResponseDto']>(
        `/api/tenant-roles/${id}/members`,
        'Failed to load role members',
      )
      return response.data
    },
  })
}

function useInvalidateRoles() {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: tenantRoleKeys.all })
    void queryClient.invalidateQueries({ queryKey: tenantMemberKeys.all })
  }
}

export function useCreateTenantRole() {
  const onSuccess = useInvalidateRoles()
  return useMutation({
    mutationKey: [...tenantRoleKeys.all, 'create'],
    mutationFn: async (body: components['schemas']['CreateTenantRoleDto']) =>
      fetchJsonWithAuth<TenantRole>('/api/tenant-roles', 'Failed to create role', { method: 'POST', ...jsonBody(body) }),
    onSuccess,
  })
}

export function useUpdateTenantRole() {
  const onSuccess = useInvalidateRoles()
  return useMutation({
    mutationKey: [...tenantRoleKeys.all, 'update'],
    mutationFn: async ({ id, body }: { id: string; body: components['schemas']['UpdateTenantRoleDto'] }) =>
      fetchJsonWithAuth<TenantRole>(`/api/tenant-roles/${id}`, 'Failed to save role', { method: 'PATCH', ...jsonBody(body) }),
    onSuccess,
  })
}

export function useArchiveTenantRole() {
  const onSuccess = useInvalidateRoles()
  return useMutation({
    mutationKey: [...tenantRoleKeys.all, 'archive'],
    mutationFn: async ({ id, expectedVersion }: { id: string; expectedVersion: number }) =>
      fetchJsonWithAuth<TenantRole>(
        `/api/tenant-roles/${id}/archive`,
        'Failed to archive role',
        { method: 'POST', ...jsonBody({ expectedVersion }) },
      ),
    onSuccess,
  })
}

export function useMemberRoles(memberId: string, enabled: boolean) {
  return useQuery<MemberRoles>({
    queryKey: memberRoleKeys.roles(memberId),
    enabled,
    queryFn: async () => fetchJsonWithAuth(`/api/tenant-members/${memberId}/roles`, 'Failed to load member roles'),
  })
}

/** Effective permissions now and with the draft; nothing is written. */
export function useMemberRolesPreview(
  memberId: string,
  assignments: readonly PreviewAssignment[],
  enabled: boolean,
  roleVersions: readonly number[],
) {
  return useQuery<MemberRolesPreview>({
    queryKey: [...memberRoleKeys.preview(memberId, assignments), roleVersions],
    enabled,
    queryFn: async () =>
      fetchJsonWithAuth(
        `/api/tenant-members/${memberId}/roles/preview`,
        'Failed to load permissions',
        { method: 'POST', ...jsonBody({ assignments }) },
      ),
  })
}

export function useReplaceMemberRoles() {
  const queryClient = useQueryClient()
  const invalidate = useInvalidateRoles()
  return useMutation({
    mutationKey: [...tenantMemberKeys.all, 'set-roles'],
    mutationFn: async ({ id, body }: { id: string; body: components['schemas']['ReplaceMemberRolesDto'] }) =>
      fetchJsonWithAuth<MemberRoles>(
        `/api/tenant-members/${id}/roles`,
        'Failed to save member roles',
        { method: 'PUT', ...jsonBody(body) },
      ),
    onSuccess: (roles, { id }) => {
      queryClient.setQueryData(memberRoleKeys.roles(id), roles)
      invalidate()
    },
  })
}
