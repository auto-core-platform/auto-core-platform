import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  tenantRoleKeys,
  useMemberRoles,
  useReplaceMemberRoles,
  type MemberRoles,
  type TenantRole,
} from '@/api/tenant-roles'
import { registerUnsavedGuard } from '@/lib/unsaved-input'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'

import {
  isSameSelection,
  rebaseSelection,
  saveAssignments,
  selectionOf,
  withoutGoneRoles,
  type Selection,
} from './member-role-draft'

const CONFLICTS = new Set(['TENANT_MEMBER_ROLES_CONFLICT', 'TENANT_ROLE_VERSION_CONFLICT', 'TENANT_ROLE_ARCHIVED'])

type State = { base: MemberRoles; selection: Selection }

const stateOf = (roles: MemberRoles): State => ({ base: roles, selection: selectionOf(roles) })

/** The member's role set as a draft; only "Save" writes it. */
export function useMemberRoleDraft(memberId: string, roles: readonly TenantRole[], onSaved: () => void) {
  const { t } = useTranslation('settings')
  const queryClient = useQueryClient()
  const query = useMemberRoles(memberId, true)
  const replace = useReplaceMemberRoles()
  const [state, setState] = React.useState<State | null>(null)
  const [conflict, setConflict] = React.useState(false)
  const [reloading, setReloading] = React.useState(false)
  const dirty = state !== null && !isSameSelection(selectionOf(state.base), state.selection)
  const server = query.data

  // A newer answer replaces an untouched draft; an edited one keeps its base, so saving it gets the 409.
  React.useEffect(() => {
    if (!server) return
    setState((current) =>
      current && !isSameSelection(selectionOf(current.base), current.selection) ? current : stateOf(server),
    )
  }, [server])

  React.useEffect(() => registerUnsavedGuard(() => dirty), [dirty])

  const save = async () => {
    if (!state) return
    try {
      const saved = await replace.mutateAsync({
        id: memberId,
        body: {
          expectedMemberVersion: state.base.authorizationVersion,
          assignments: saveAssignments(state.selection, roles),
        },
      })
      setState(stateOf(saved))
      toast.success(t('team.roles.toast.assigned'))
      onSaved()
    } catch (error: unknown) {
      if (CONFLICTS.has(getErrorCode(error) ?? '')) return setConflict(true)
      toast.error(getErrorMessage(error, t('team.roles.toast.assignFailed')))
    }
  }

  const reload = async () => {
    setReloading(true)
    try {
      await queryClient.refetchQueries({ queryKey: tenantRoleKeys.list() }, { throwOnError: true })
      const { data } = await query.refetch({ throwOnError: true })
      if (!data || !state) return
      const current = selectionOf(data)
      const rebased = rebaseSelection(selectionOf(state.base), state.selection, current)
      const fresh = queryClient.getQueryData<TenantRole[]>(tenantRoleKeys.list())
      const selection = fresh ? withoutGoneRoles(rebased, fresh) : rebased
      if (selection.size < rebased.size) toast.info(t('team.roles.toast.gone'))
      setState({ base: data, selection })
      setConflict(false)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('team.roles.loadFailed')))
    } finally {
      setReloading(false)
    }
  }

  return {
    selection: state?.selection ?? null,
    dirty,
    conflict,
    reloading,
    saving: replace.isPending,
    error: query.error,
    retry: () => void query.refetch(),
    change: (next: (current: Selection) => Selection) =>
      setState((current) => (current ? { ...current, selection: next(current.selection) } : current)),
    save,
    reload,
  }
}
