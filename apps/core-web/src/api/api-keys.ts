import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from './generated/openapi'
import { canAll, type Access, type PermissionId } from '@/access/access'
import { fetchWithAuth } from './client'
import { throwHttpError } from '@/lib/error-utils'

export type TenantApiKey = components['schemas']['TenantApiKeyResponseDto']
export type TenantApiKeyCreated = components['schemas']['TenantApiKeyCreatedResponseDto']
export type TenantApiKeyList = components['schemas']['TenantApiKeyListResponseDto']
export type CreateTenantApiKeyPayload = components['schemas']['CreateTenantApiKeyDto']
export type TenantApiKeyRequestPage = components['schemas']['TenantApiKeyRequestPageResponseDto']
export type PublicApiScope = CreateTenantApiKeyPayload['scopes'][number]

export const API_KEY_SCOPE_OPTIONS: readonly {
  value: PublicApiScope
  label: string
  description: string
  write?: boolean
}[] = [
  { value: 'customers:read', label: 'Customers', description: 'Names, contact details and addresses.' },
  { value: 'vehicles:read', label: 'Vehicles', description: 'Vehicle identity: make, model, VIN and plate.' },
  { value: 'invoices:read', label: 'Invoices', description: 'Invoice headers and totals.' },
  { value: 'workshop-orders:read', label: 'Workshop orders', description: 'Status and scheduling of workshop orders.' },
  { value: 'stock:read', label: 'Parts stock', description: 'Parts quantities per storage location.' },
  { value: 'appointments:write', label: 'Appointments', description: 'Request appointments.', write: true },
]

/** Write scopes appear only when the tenant flag public_api_write is on (ADR-0042 section 7). */
export function visibleApiKeyScopeOptions(publicApiWriteEnabled: boolean) {
  return API_KEY_SCOPE_OPTIONS.filter((option) => publicApiWriteEnabled || !option.write)
}

/**
 * Permissions the creator must hold to grant a write scope (AUT-874; mirrors the API's
 * PUBLIC_API_WRITE_SCOPE_PERMISSIONS). The server still enforces it, this only keeps the picker honest.
 */
const WRITE_SCOPE_PERMISSIONS: Readonly<Record<Extract<PublicApiScope, `${string}:write`>, readonly PermissionId[]>> = {
  'appointments:write': ['customer.create', 'vehicle.create', 'workshop.order.create'],
}

/** Scopes the signed-in user may offer: write scopes need the tenant flag and the creator's own permissions. */
export function grantableApiKeyScopeOptions(publicApiWriteEnabled: boolean, access: Access | null | undefined) {
  return visibleApiKeyScopeOptions(publicApiWriteEnabled).filter(
    (option) => !option.write || canAll(access, WRITE_SCOPE_PERMISSIONS[option.value as keyof typeof WRITE_SCOPE_PERMISSIONS]),
  )
}

/** Write scopes the platform flag keeps off: shown disabled with a reason instead of silently missing. */
export function platformLockedApiKeyScopeOptions(publicApiWriteEnabled: boolean) {
  return publicApiWriteEnabled ? [] : API_KEY_SCOPE_OPTIONS.filter((option) => option.write)
}

export const tenantApiKeyKeys = {
  all: ['tenant-api-keys'] as const,
  list: () => [...tenantApiKeyKeys.all, 'list'] as const,
  requests: (id: string, page: number) => [...tenantApiKeyKeys.all, 'requests', id, page] as const,
}

export function useTenantApiKeys() {
  return useQuery<TenantApiKeyList>({
    queryKey: tenantApiKeyKeys.list(),
    queryFn: async () => {
      const response = await fetchWithAuth('/api/tenant-api-keys')
      if (!response.ok) {
        await throwHttpError(response, 'Failed to load API keys')
      }
      return response.json()
    },
  })
}

export const API_KEY_REQUEST_PAGE_SIZE = 10

/** Request log of one key (executed and refused calls), newest first. */
export function useTenantApiKeyRequests(id: string, page: number, enabled: boolean) {
  return useQuery<TenantApiKeyRequestPage>({
    queryKey: tenantApiKeyKeys.requests(id, page),
    enabled,
    queryFn: async () => {
      const response = await fetchWithAuth(
        `/api/tenant-api-keys/${id}/requests?page=${page}&pageSize=${API_KEY_REQUEST_PAGE_SIZE}`,
      )
      if (!response.ok) {
        await throwHttpError(response, 'Failed to load API key requests')
      }
      return response.json()
    },
  })
}

export function useCreateTenantApiKey() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (payload: CreateTenantApiKeyPayload) => {
      const response = await fetchWithAuth('/api/tenant-api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      if (!response.ok) {
        await throwHttpError(response, 'Failed to create API key')
      }

      return response.json() as Promise<TenantApiKeyCreated>
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: tenantApiKeyKeys.all })
    },
  })
}

export function useRevokeTenantApiKey() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (id: string) => {
      const response = await fetchWithAuth(`/api/tenant-api-keys/${id}/revoke`, { method: 'POST' })

      if (!response.ok) {
        await throwHttpError(response, 'Failed to revoke API key')
      }

      return response.json() as Promise<TenantApiKey>
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: tenantApiKeyKeys.all })
    },
  })
}

export type RenewTenantApiKeyPayload = components['schemas']['RenewTenantApiKeyDto']

export function useRenewTenantApiKey() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationKey: ['tenant-api-keys', 'renew'],
    mutationFn: async ({ id, payload }: { id: string; payload: RenewTenantApiKeyPayload }) => {
      const response = await fetchWithAuth(`/api/tenant-api-keys/${id}/renew`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      if (!response.ok) {
        await throwHttpError(response, 'Failed to renew API key')
      }

      return response.json() as Promise<TenantApiKeyCreated>
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: tenantApiKeyKeys.all })
    },
  })
}
