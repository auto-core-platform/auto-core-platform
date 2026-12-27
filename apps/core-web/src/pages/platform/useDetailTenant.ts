import { isLegacyOwner } from '@/access/legacy-roles'
import { type PlatformTenant, type PlatformTenantMember, usePlatformTenantMembers } from '@/api/platform-tenants'

/**
 * The open tenant may not be on the loaded list page, so its row never refetches. Its member list does,
 * and the platform can only add or reactivate members, so it may raise these values but never lower them.
 */
function withMembers(tenant: PlatformTenant, members: PlatformTenantMember[]): PlatformTenant {
  return {
    ...tenant,
    memberCount: Math.max(tenant.memberCount, members.length),
    hasOwner: tenant.hasOwner || members.some((member) => member.isActive && isLegacyOwner(member.role)),
  }
}

/** The tenant shown in the detail sheet: the loaded list row, else the selected one (AUT-3230). */
export function useDetailTenant(loaded: PlatformTenant[], selected: PlatformTenant | null) {
  const tenant = loaded.find((row) => row.id === selected?.id) ?? selected
  const { data } = usePlatformTenantMembers(tenant?.id)
  return tenant && data ? withMembers(tenant, data) : tenant
}
