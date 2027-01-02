import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  fetchRoleMembers,
  tenantRoleKeys,
  useArchiveTenantRole,
  useCreateTenantRole,
  useUpdateTenantRole,
  type TenantRole,
  type TenantRoleMember,
} from '@/api/tenant-roles'
import { registerUnsavedGuard } from '@/lib/unsaved-input'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'

import { draftOf, isRoleDirty, permissionChanges, rebaseRoleDraft, type RoleDraft } from './role-draft'

const CONFLICT = 'TENANT_ROLE_VERSION_CONFLICT'
const NAME_TAKEN = 'TENANT_ROLE_NAME_TAKEN'

/** Draft, explicit save and archive of one role; `initial` is null for a new one. Nothing saves by itself. */
export function useRoleEditor(initial: TenantRole | null, onDone: () => void) {
  const { t } = useTranslation('settings')
  const queryClient = useQueryClient()
  const createRole = useCreateTenantRole()
  const updateRole = useUpdateTenantRole()
  const archiveRole = useArchiveTenantRole()
  const [role, setRole] = React.useState(initial)
  const [draft, setDraft] = React.useState<RoleDraft>(() => draftOf(initial))
  const [conflict, setConflict] = React.useState(false)
  const [nameError, setNameError] = React.useState<string | null>(null)
  const [holders, setHolders] = React.useState<TenantRoleMember[] | null>(null)
  const [busy, setBusy] = React.useState(false)
  const base = React.useMemo(() => draftOf(role), [role])
  const dirty = isRoleDirty(base, draft)

  React.useEffect(() => registerUnsavedGuard(() => dirty), [dirty])

  const fail = (error: unknown, fallback: string) => {
    const code = getErrorCode(error)
    if (code === CONFLICT) return setConflict(true)
    if (code === NAME_TAKEN) return setNameError(getErrorMessage(error, fallback))
    toast.error(getErrorMessage(error, fallback))
  }

  const run = async (action: () => Promise<unknown>, done: string, failed: string) => {
    setBusy(true)
    try {
      await action()
      toast.success(done)
      onDone()
    } catch (error: unknown) {
      fail(error, failed)
    } finally {
      setBusy(false)
    }
  }

  const apply = () => {
    setHolders(null)
    const body = { name: draft.name.trim(), permissionIds: [...draft.permissionIds] }
    return run(
      () =>
        role
          ? updateRole.mutateAsync({ id: role.id, body: { ...body, expectedVersion: role.version } })
          : createRole.mutateAsync(body),
      t('team.roles.toast.saved'),
      t('team.roles.toast.saveFailed'),
    )
  }

  /** An edit of a role somebody holds is confirmed first; the holders are read at this moment. */
  const save = async () => {
    if (!role) return apply()
    setBusy(true)
    try {
      const members = await fetchRoleMembers(queryClient, role.id)
      if (members.length === 0) return await apply()
      setHolders(members)
    } catch (error: unknown) {
      fail(error, t('team.roles.toast.saveFailed'))
    } finally {
      setBusy(false)
    }
  }

  const reload = async () => {
    setBusy(true)
    try {
      await queryClient.refetchQueries({ queryKey: tenantRoleKeys.list() }, { throwOnError: true })
      const current = queryClient.getQueryData<TenantRole[]>(tenantRoleKeys.list())?.find((r) => r.id === role?.id)
      if (!current) {
        toast.error(t('team.roles.toast.gone'))
        return onDone()
      }
      setDraft(rebaseRoleDraft(base, draft, draftOf(current)))
      setRole(current)
      setConflict(false)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('team.roles.loadFailed')))
    } finally {
      setBusy(false)
    }
  }

  const archive = () =>
    run(
      () => archiveRole.mutateAsync({ id: role!.id, expectedVersion: role!.version }),
      t('team.roles.toast.archived'),
      t('team.roles.toast.archiveFailed'),
    )

  return {
    role,
    base,
    draft,
    dirty,
    busy,
    conflict,
    nameError,
    holders,
    changes: permissionChanges(base, draft),
    setName: (name: string) => {
      setNameError(null)
      setDraft((current) => ({ ...current, name }))
    },
    togglePermission: (id: string, checked: boolean) =>
      setDraft((current) => {
        const permissionIds = new Set(current.permissionIds)
        if (checked) permissionIds.add(id)
        else permissionIds.delete(id)
        return { ...current, permissionIds }
      }),
    save,
    apply,
    closeConfirm: () => setHolders(null),
    reload,
    archive,
  }
}
