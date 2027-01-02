import type { MemberRoles, PreviewAssignment, RoleAssignment, TenantRole } from '@/api/tenant-roles'

/** One assignment as `roleId|siteId`; an empty site is "all sites". */
export type Selection = ReadonlySet<string>

const keyOf = (roleId: string, siteId: string | null | undefined) => `${roleId}|${siteId ?? ''}`

function parts(key: string): { roleId: string; siteId: string | null } {
  const [roleId, siteId] = key.split('|')
  return { roleId, siteId: siteId || null }
}

export function selectionOf(roles: MemberRoles): Selection {
  return new Set(roles.assignments.map((a) => keyOf(a.roleId, a.siteId)))
}

export function hasRole(selection: Selection, roleId: string): boolean {
  return [...selection].some((key) => parts(key).roleId === roleId)
}

export function hasAllSites(selection: Selection, roleId: string): boolean {
  return selection.has(keyOf(roleId, null))
}

export function hasSite(selection: Selection, roleId: string, siteId: string): boolean {
  return selection.has(keyOf(roleId, siteId))
}

function withoutRole(selection: Selection, roleId: string): Set<string> {
  return new Set([...selection].filter((key) => parts(key).roleId !== roleId))
}

/** A role is added for all sites and removed with every site. */
export function toggleRole(selection: Selection, roleId: string, checked: boolean): Selection {
  const next = withoutRole(selection, roleId)
  if (checked) next.add(keyOf(roleId, null))
  return next
}

/**
 * "All sites" and single sites exclude each other. Removing the last site removes the role: it never widens to
 * all sites by itself.
 */
export function toggleSite(
  selection: Selection,
  roleId: string,
  siteId: string | null,
  checked: boolean,
): Selection {
  const next = new Set(selection)
  if (!checked) {
    next.delete(keyOf(roleId, siteId))
    return next
  }
  if (siteId === null) return toggleRole(selection, roleId, true)
  next.delete(keyOf(roleId, null))
  next.add(keyOf(roleId, siteId))
  return next
}

export function isSameSelection(a: Selection, b: Selection): boolean {
  return a.size === b.size && [...a].every((key) => b.has(key))
}

/** After a conflict: the user's added and removed assignments on top of the current ones. */
export function rebaseSelection(base: Selection, draft: Selection, current: Selection): Selection {
  const next = new Set(current)
  for (const key of draft) if (!base.has(key)) next.add(key)
  for (const key of base) if (!draft.has(key)) next.delete(key)
  return next
}

/** A role that was archived meanwhile has no checkbox left, so it must not stay in the draft. */
export function withoutGoneRoles(selection: Selection, roles: readonly TenantRole[]): Selection {
  const known = new Set(roles.map((role) => role.id))
  return new Set([...selection].filter((key) => known.has(parts(key).roleId)))
}

/** Sorted, so the same selection asks the preview once. */
export function previewAssignments(selection: Selection): PreviewAssignment[] {
  return [...selection].sort().map((key) => {
    const { roleId, siteId } = parts(key)
    return { roleId, siteId }
  })
}

export function saveAssignments(selection: Selection, roles: readonly TenantRole[]): RoleAssignment[] {
  const versions = new Map(roles.map((role) => [role.id, role.version]))
  return previewAssignments(selection).map(({ roleId, siteId }) => ({
    roleId,
    siteId,
    expectedRoleVersion: versions.get(roleId) ?? 1,
  }))
}

/** ADR-0034 §2a: a role for one site needs a system role for all sites too, except for an owner. */
export function lacksSystemRole(selection: Selection, roles: readonly TenantRole[], isOwner: boolean): boolean {
  if (isOwner) return false
  const all = [...selection].map(parts)
  if (!all.some(({ siteId }) => siteId)) return false
  const system = new Set(roles.filter((role) => role.systemKey).map((role) => role.id))
  return !all.some(({ roleId, siteId }) => !siteId && system.has(roleId))
}

/** A role the actor may hand out: every permission in it is one they hold (ADR-0034 §4). */
export function isGrantable(role: TenantRole, held: ReadonlySet<string>): boolean {
  return role.permissionIds.every((id) => held.has(id))
}

export function holdsUngrantable(
  selection: Selection,
  roles: readonly TenantRole[],
  held: ReadonlySet<string>,
): boolean {
  return roles.some((role) => hasRole(selection, role.id) && !isGrantable(role, held))
}
