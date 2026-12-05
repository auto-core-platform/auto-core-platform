import type { PermissionId } from './permission-ids.generated'
import rolePermissions from './role-permissions.generated.json'

export type FixtureRole = 'OWNER' | 'ADMIN' | 'TECH' | 'SALES' | 'DEMO' | 'ACCOUNTING'

/** What each legacy role holds, generated from the API's legacy adapter. */
export const ROLE_PERMISSIONS = rolePermissions as Record<FixtureRole, readonly PermissionId[]>
