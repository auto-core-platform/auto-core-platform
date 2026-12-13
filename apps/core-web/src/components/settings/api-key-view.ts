import type { PublicApiScope, TenantApiKey } from '@/api/api-keys'

export const SCOPE_I18N_KEYS = {
  'customers:read': 'customers_read',
  'vehicles:read': 'vehicles_read',
  'invoices:read': 'invoices_read',
  'workshop-orders:read': 'workshop_orders_read',
  'stock:read': 'stock_read',
  'appointments:write': 'appointments_write',
} as const satisfies Record<PublicApiScope, string>

export type ApiKeyStatusFilter = 'ACTIVE' | 'EXPIRED' | 'REVOKED'

export const API_KEY_STATUS_FILTERS: readonly ApiKeyStatusFilter[] = ['ACTIVE', 'EXPIRED', 'REVOKED']

export const DEFAULT_API_KEY_STATUS_FILTER: ApiKeyStatusFilter = 'ACTIVE'

/** Keys of one status; the list defaults to the active ones so revoked partners do not clutter it. */
export function filterApiKeysByStatus(keys: readonly TenantApiKey[], filter: ApiKeyStatusFilter): TenantApiKey[] {
  return keys.filter((key) => key.status === filter)
}
