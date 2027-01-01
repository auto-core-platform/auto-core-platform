import type { LegacyRole } from './operation-types.js';
import { shadowStateOfLegacyRole } from './shadow-roles.js';

/**
 * A `tenant_members` row as the application writers leave it for a role: the legacy column plus the OWNER/DEMO
 * flags and role assignments that authorization reads. `null` is a member without any role.
 */
export function memberRow<T extends object>(
  role: LegacyRole | null,
  overrides?: T,
) {
  const shadow = role ? shadowStateOfLegacyRole(role) : null;
  return {
    role,
    is_owner: shadow?.isOwner ?? false,
    is_demo: shadow?.isDemo ?? false,
    roleAssignments: (shadow?.roleKeys ?? []).map((key) => ({
      role: {
        id: `role-${key}`,
        system_key: key as string | null,
        is_active: true,
        version: 1,
        permission_ids: [] as string[],
      },
    })),
    authorization_version: 1,
    can_collect_payment: false,
    can_approve_dunning: false,
    demo_access_expires_at: null as Date | null,
    ...(overrides as T),
  };
}
