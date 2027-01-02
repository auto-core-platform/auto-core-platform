import type { Prisma } from '@prisma/client';
import type { PermissionId } from '../permissions/permission-catalogue.js';
import { forbiddenPermission } from '../permissions/forbidden-permission.js';
import {
  accessOfMember,
  loadMemberAccess,
  type EffectiveAccess,
  type MemberAccessRow,
} from '../permissions/permission-resolver.js';
import { permissionNotHeld } from './tenant-role.errors.js';

export type RoleManager = {
  userId: string;
  tenantId: string;
};

/**
 * ADR-0034 §4: the permission alone is not enough. The actor must also be OWNER or hold the protected ADMIN
 * role, and never DEMO. Read from current database state, inside the transaction of a write.
 */
export async function requireRoleManager(
  db: Pick<Prisma.TransactionClient, 'tenantMember'>,
  actor: RoleManager,
  permission: 'role.manage' | 'member.roles.manage',
): Promise<EffectiveAccess> {
  const access = await loadMemberAccess(db, actor);
  const roles = access?.roles ?? [];
  const eligible = roles.includes('OWNER') || roles.includes('ADMIN');
  if (
    !access ||
    !eligible ||
    roles.includes('DEMO') ||
    !access.permissions.has(permission)
  ) {
    throw forbiddenPermission();
  }
  return access;
}

/** ADR-0034 §4 anti-escalation: nothing outside the actor's own effective permissions. */
export function assertHeld(
  granted: Iterable<string>,
  actor: EffectiveAccess,
): void {
  const missing = [...granted].filter(
    (id) => !actor.permissions.has(id as PermissionId),
  );
  if (missing.length > 0) throw permissionNotHeld(missing.sort());
}

export type RequestedRole = {
  siteId: string | null;
  role: MemberAccessRow['roleAssignments'][number]['role'];
};

/**
 * The complete permission set the member would hold must be held by the actor: without a site, and at every
 * site with an assignment (that site's assignments count together with the ones for all sites).
 */
export function assertAssignmentHeld(
  target: MemberAccessRow,
  requested: readonly RequestedRole[],
  actor: EffectiveAccess,
  actorSites: ReadonlyMap<string, EffectiveAccess>,
): void {
  const siteIds = new Set(
    requested.flatMap(({ siteId }) => (siteId ? [siteId] : [])),
  );
  for (const siteId of [null, ...siteIds]) {
    const roleAssignments = requested.filter(
      (entry) => !entry.siteId || entry.siteId === siteId,
    );
    // The OWNER and DEMO baselines are not granted by this write.
    const resulting = accessOfMember({
      ...target,
      is_owner: false,
      is_demo: false,
      roleAssignments,
    });
    assertHeld(
      resulting.permissions,
      (siteId ? actorSites.get(siteId) : undefined) ?? actor,
    );
  }
}
