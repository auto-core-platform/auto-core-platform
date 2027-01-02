import { useTranslation } from 'react-i18next'

import type { TenantMember, TenantMemberRole } from '@/api/tenant-members'
import type { TeamMemberAccess } from '@/access/team-member-access'
import { Button } from '@/components/ui/button'
import { getErrorMessage } from '@/lib/error-utils'

import { MemberRoleField } from '../team-member-confirm'
import { MemberRolesSection } from './MemberRolesSection'
import { useRoleAdmin } from './use-role-admin'

/**
 * With the right to manage member roles the role set is edited here. The single-role change stays below: it is
 * the one way to set the owner or, without workshop rights of their own, a mechanic; it replaces all roles.
 */
export function MemberRoleControls({
  member,
  access,
  callerRole,
  isPending,
  onRoleChange,
  onRolesSaved,
  onDirtyChange,
}: {
  member: TenantMember
  access: TeamMemberAccess
  callerRole: string | undefined
  isPending: boolean
  onRoleChange: (role: TenantMemberRole, replaceRoles?: boolean) => void
  onRolesSaved: () => void
  onDirtyChange: (dirty: boolean) => void
}) {
  const { t } = useTranslation('settings')
  const { canManageMemberRoles, roles, error, refetch } = useRoleAdmin()
  const roleField = (
    <MemberRoleField
      member={member}
      access={access}
      callerRole={callerRole}
      isPending={isPending}
      onRoleChange={onRoleChange}
    />
  )
  // Without the list the single-role select would pose as the member's roles: say what is missing.
  if (canManageMemberRoles && !roles && error) {
    return (
      <div role='alert' className='space-y-2 text-sm text-destructive'>
        <p>{getErrorMessage(error, t('team.roles.loadFailed'))}</p>
        <Button variant='outline' className='min-h-11' onClick={() => void refetch()}>
          {t('team.retry')}
        </Button>
      </div>
    )
  }
  if (!canManageMemberRoles || !roles) return roleField
  return (
    <div className='space-y-4'>
      <MemberRolesSection
        member={member}
        roles={roles}
        locked={access.locked}
        onSaved={onRolesSaved}
        onDirtyChange={onDirtyChange}
      />
      {access.locked ? (
        roleField
      ) : (
        <details className='rounded-md border px-3'>
          <summary className='flex min-h-11 cursor-pointer items-center text-sm font-medium'>
            {t('team.roles.member.replace')}
          </summary>
          <div className='pb-3'>{roleField}</div>
        </details>
      )}
    </div>
  )
}
