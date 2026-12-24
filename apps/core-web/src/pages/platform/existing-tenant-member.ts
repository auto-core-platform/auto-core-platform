import { normalizeApiError } from '@/api/api-error'
import type { TenantMemberRole } from '@/api/tenant-members'
import { getErrorCode } from '@/lib/error-utils'

/** The member an invite ran into; the invite itself never changes it (AUT-3222). */
export type ExistingTenantMember = {
  memberId: string
  email: string
  role: TenantMemberRole
  isActive: boolean
}

export function toExistingTenantMember(error: unknown, email: string): ExistingTenantMember | null {
  if (getErrorCode(error) !== 'TENANT_MEMBER_ALREADY_EXISTS') return null
  const { memberId, role, isActive } = normalizeApiError(error)?.params ?? {}
  if (!memberId || !role) return null
  return { memberId, email, role: role as TenantMemberRole, isActive: isActive === 'true' }
}
