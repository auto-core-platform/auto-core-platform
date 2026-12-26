import type { TFunction } from 'i18next'

import type { PublicApiScope, TenantApiKey } from '@/api/api-keys'
import { formatDateTime } from '@/lib/format'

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

/** "Revoked on <date> by <user>" for a revoked key, else an empty string (so the phone card hides the field). */
export function apiKeyRevocationNote(key: TenantApiKey, t: TFunction<'settings'>): string {
  if (key.status !== 'REVOKED' || !key.revokedAt) return ''
  const date = formatDateTime(key.revokedAt)
  return key.revokedByEmail ? t('apiKeys.revokedByAt', { date, user: key.revokedByEmail }) : t('apiKeys.revokedAt', { date })
}

/** "Created by <user> (locked)" for a deactivated creator (AUT-3522), else the creator's e-mail. */
export function apiKeyCreatorLabel(key: TenantApiKey, t: TFunction<'settings'>): string {
  if (!key.createdByEmail) return t('apiKeys.unknownCreator')
  return key.createdByDeactivated ? t('apiKeys.createdByLocked', { user: key.createdByEmail }) : key.createdByEmail
}
