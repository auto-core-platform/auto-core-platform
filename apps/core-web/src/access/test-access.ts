import { toAccess, type Access, type PermissionId } from './access'
import { ROLE_PERMISSIONS, type FixtureRole } from './role-permissions'

/** Test helper: the access a legacy role holds, generated from the backend adapter. A missing role holds nothing. */
export function accessForRole(role: FixtureRole | null | undefined): Access {
  const permissions = role ? ROLE_PERMISSIONS[role] : []
  return toAccess({
    permissions,
    uiProfile: role === 'TECH' ? 'MECHANIC' : permissions.length > 0 ? 'STANDARD' : 'NONE',
    permissionsVersion: `test-${role ?? 'none'}`,
  })
}

/** Test helper: the access of a member who holds exactly these rights, as with a custom role. */
export function accessWith(permissions: readonly PermissionId[]): Access {
  return toAccess({ permissions, uiProfile: 'STANDARD', permissionsVersion: 'test-custom' })
}
