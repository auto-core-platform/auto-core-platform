import type { PermissionId } from './permission-ids.generated'

export type { PermissionId }

/** Presentation profile resolved by the API. It never grants access. */
export type UiProfile = 'STANDARD' | 'MECHANIC' | 'NONE'

/**
 * The signed-in member's effective access in the active tenant, as `GET /api/me/permissions` returns it.
 * This module is the only place that decides from permissions; everything else asks `can` / `canAny`.
 */
export type Access = {
  /** False until the first answer of the API. Nothing is allowed before then. */
  ready: boolean
  /** True when the answer could not be loaded (and none is cached): the shell offers a retry instead of loading forever. */
  failed: boolean
  permissions: ReadonlySet<PermissionId>
  uiProfile: UiProfile | null
  permissionsVersion: string | null
}

export const NO_ACCESS: Access = {
  ready: false,
  failed: false,
  permissions: new Set<PermissionId>(),
  uiProfile: null,
  permissionsVersion: null,
}

export function toAccess(
  response: { permissions: readonly string[]; uiProfile: UiProfile; permissionsVersion: string } | null | undefined,
): Access {
  if (!response) return NO_ACCESS
  return {
    ready: true,
    failed: false,
    permissions: new Set(response.permissions as readonly PermissionId[]),
    uiProfile: response.uiProfile,
    permissionsVersion: response.permissionsVersion,
  }
}

export function can(access: Access | null | undefined, permission: PermissionId): boolean {
  return access?.permissions.has(permission) ?? false
}

export function canAny(access: Access | null | undefined, permissions: readonly PermissionId[]): boolean {
  return permissions.some((permission) => can(access, permission))
}

export function canAll(access: Access | null | undefined, permissions: readonly PermissionId[]): boolean {
  return permissions.every((permission) => can(access, permission))
}

/** A member with a loaded answer but no permission at all: no privileged default, a no-access state instead. */
export function hasNoAccess(access: Access | null | undefined): boolean {
  return Boolean(access?.ready) && (access?.uiProfile === 'NONE' || access?.permissions.size === 0)
}

export function isMechanicProfile(access: Access | null | undefined): boolean {
  return access?.uiProfile === 'MECHANIC'
}
