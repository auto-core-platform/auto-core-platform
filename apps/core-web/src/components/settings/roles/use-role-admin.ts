import { useTenantRoles } from '@/api/tenant-roles'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { getErrorStatus } from '@/lib/error-utils'

/**
 * Whether the member may manage roles here. The permissions are not enough on their own: the API also wants an
 * owner or the system administrator role (ADR-0034 §4), so its 403 hides the role controls too.
 */
export function useRoleAdmin(loadRoles = true) {
  const access = useAccess()
  const allowed = can(access, 'role.manage')
  const query = useTenantRoles(allowed && loadRoles)
  const refused = getErrorStatus(query.error) === 403
  return {
    canManageRoles: allowed && !refused,
    canManageMemberRoles: allowed && !refused && can(access, 'member.roles.manage'),
    roles: query.data,
    error: query.error,
    refetch: () => void query.refetch(),
  }
}
