import { getApiErrorBody } from '@/api/api-error'

export const TENANT_INACTIVE_CODE = 'TENANT_INACTIVE'

/** AUT-1505: `/api/auth/me` rejects members of a deactivated tenant with this wire code. */
export function isTenantInactiveError(error: unknown): boolean {
  return getApiErrorBody(error)?.code === TENANT_INACTIVE_CODE
}
