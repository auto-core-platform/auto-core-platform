import { createHash } from 'node:crypto';
import {
  PERMISSION_CATALOGUE_VERSION,
  type PermissionId,
} from './permission-catalogue.js';
import type {
  UiProfile,
  MePermissionsResponseDto,
} from './me-permissions.dto.js';
import type { EffectiveAccess } from './permission-resolver.js';

/** Presentation only: the mechanic shell applies when every role is a mechanic profile; no role means no access. */
export function uiProfileOf(access: EffectiveAccess): UiProfile {
  if (!access.role) {
    return 'NONE';
  }
  return access.role === 'TECH' ? 'MECHANIC' : 'STANDARD';
}

/**
 * Opaque version of the member's authorization. In phase 1 it derives from the legacy role and the
 * catalogue version; later phases add member authorization, role versions and flags.
 */
export function permissionsVersionOf(
  access: EffectiveAccess,
  permissions: readonly PermissionId[],
): string {
  const digest = createHash('sha256')
    .update(
      JSON.stringify([PERMISSION_CATALOGUE_VERSION, access.role, permissions]),
    )
    .digest('hex')
    .slice(0, 16);
  return `p${PERMISSION_CATALOGUE_VERSION}-${digest}`;
}

export function buildMePermissions(
  access: EffectiveAccess,
  principal: { tenantId: string; userId: string },
): MePermissionsResponseDto {
  const permissions = [...access.permissions].sort();
  return {
    tenantId: principal.tenantId,
    memberId: principal.userId,
    permissions,
    uiProfile: uiProfileOf(access),
    permissionsVersion: permissionsVersionOf(access, permissions),
  };
}
