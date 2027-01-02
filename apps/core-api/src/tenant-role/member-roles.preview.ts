import {
  accessOfMember,
  type MemberAccessRow,
} from '../permissions/permission-resolver.js';
import { siteBoundPermissions } from '../permissions/site-bound-operations.js';
import type { MemberPermissionSetDto } from './dto/tenant-role.dto.js';
import type { RequestedRole } from './tenant-role.policy.js';

/**
 * What a member may do with a set of assignments (ADR-0034 §2 and §2a): the assignments without a site count
 * everywhere; those of one site add only the site-bound permissions there.
 */
export function effectivePermissionSet(
  target: MemberAccessRow,
  requested: readonly RequestedRole[],
): MemberPermissionSetDto {
  const accessWith = (roleAssignments: readonly RequestedRole[]) =>
    accessOfMember({ ...target, roleAssignments }).permissions;
  const everywhere = accessWith(requested.filter((entry) => !entry.siteId));
  const siteBound = siteBoundPermissions();
  const siteIds = [
    ...new Set(requested.flatMap(({ siteId }) => (siteId ? [siteId] : []))),
  ].sort();
  return {
    permissionIds: [...everywhere].sort(),
    sites: siteIds.map((siteId) => ({
      siteId,
      permissionIds: [
        ...accessWith(
          requested.filter((entry) => !entry.siteId || entry.siteId === siteId),
        ),
      ]
        .filter((id) => !everywhere.has(id) && siteBound.has(id))
        .sort(),
    })),
  };
}
