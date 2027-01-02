import type { TenantRole } from '@/api/tenant-roles'

export type RoleDraft = { name: string; permissionIds: ReadonlySet<string> }

export function draftOf(role: TenantRole | null): RoleDraft {
  return { name: role?.name ?? '', permissionIds: new Set(role?.permissionIds) }
}

export function permissionChanges(base: RoleDraft, draft: RoleDraft) {
  return {
    added: [...draft.permissionIds].filter((id) => !base.permissionIds.has(id)),
    removed: [...base.permissionIds].filter((id) => !draft.permissionIds.has(id)),
  }
}

export function isRoleDirty(base: RoleDraft, draft: RoleDraft): boolean {
  const { added, removed } = permissionChanges(base, draft)
  return added.length > 0 || removed.length > 0 || base.name.trim() !== draft.name.trim()
}

/**
 * After a version conflict: what the user changed is applied on the current role, so nobody else's change is
 * silently undone by saving again.
 */
export function rebaseRoleDraft(base: RoleDraft, draft: RoleDraft, current: RoleDraft): RoleDraft {
  const { added, removed } = permissionChanges(base, draft)
  const permissionIds = new Set([...current.permissionIds, ...added])
  removed.forEach((id) => permissionIds.delete(id))
  return {
    name: draft.name.trim() === base.name.trim() ? current.name : draft.name,
    permissionIds,
  }
}
