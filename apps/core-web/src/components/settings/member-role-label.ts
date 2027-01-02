import type { TFunction } from 'i18next'

import type { TenantMember } from '@/api/tenant-members'
import { memberFlagRole } from '@/access/team-member-access'
import { formatTenantMemberRole } from '@/lib/i18n'

import { roleName } from './roles/role-name'

/**
 * The roles a member holds, for the list. The stored `role` column alone would show "Mechanic" for a member with
 * custom roles or none (ADR-0034); owner and demo are flags on top of the assigned roles.
 */
export function memberRoleLabel(member: TenantMember, t: TFunction<'settings'>): string {
  const assigned = member.assignedRoles
  if (!assigned) return formatTenantMemberRole(member.role)
  const flag = memberFlagRole(member)
  const flags = flag ? [formatTenantMemberRole(flag)] : []
  const names = [...flags, ...assigned.map(roleName)]
  return names.length > 0 ? names.join(', ') : t('team.roles.none')
}

/** True when the single-role change would remove roles that the role column does not show. */
export function hasRolesBesideColumn(member: TenantMember): boolean {
  const assigned = member.assignedRoles
  if (!assigned) return false
  // Owner and demo are flags: every assigned role comes on top of what the column says.
  if (memberFlagRole(member)) return assigned.length > 0
  return assigned.length !== 1 || !assigned[0].systemKey
}
