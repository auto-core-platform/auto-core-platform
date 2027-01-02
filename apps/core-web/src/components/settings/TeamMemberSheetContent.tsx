import { useTranslation } from 'react-i18next'

import type { TenantMember, TenantMemberRole } from '@/api/tenant-members'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { MemberStatusToggle } from './team-member-confirm'
import { MemberRoleControls } from './roles/MemberRoleControls'

import { MemberApiKeysNotice } from './MemberApiKeysNotice'
import { MemberPaymentRight } from './MemberPaymentRight'
import { MemberDunningRight } from './MemberDunningRight'
import { MemberSitesSection } from './MemberSitesSection'
import { getDisplayName, type TeamMemberAccess } from '@/access/team-member-access'

export function isInvitePending(member: TenantMember) {
  return member.isActive && member.invitationStatus === 'INVITED'
}

type TeamMemberSheetContentProps = {
  member: TenantMember
  access: TeamMemberAccess
  callerRole: string | undefined
  isPending: boolean
  onRoleChange: (role: TenantMemberRole, replaceRoles?: boolean) => void
  onToggleActive: () => void
  onMemberSaved: (member: TenantMember) => void
  onRolesSaved: () => void
  onRolesDirtyChange: (dirty: boolean) => void
  onResend: () => void
  isResending: boolean
}

export function TeamMemberSheetContent({
  member,
  access,
  callerRole,
  isPending,
  onRoleChange,
  onToggleActive,
  onMemberSaved,
  onRolesSaved,
  onRolesDirtyChange,
  onResend,
  isResending,
}: TeamMemberSheetContentProps) {
  const { t } = useTranslation('settings')

  return (
    <div className='space-y-6'>
      <div className='space-y-1'>
        <p className='text-sm font-medium text-foreground'>{getDisplayName(member)}</p>
        <p className='text-sm text-muted-foreground'>{member.email}</p>
      </div>

      <MemberRoleControls
        member={member}
        access={access}
        callerRole={callerRole}
        isPending={isPending}
        onRoleChange={onRoleChange}
        onRolesSaved={onRolesSaved}
        onDirtyChange={onRolesDirtyChange}
      />

      <MemberPaymentRight member={member} locked={access.locked} onSaved={onMemberSaved} />
      <MemberDunningRight member={member} locked={access.locked} onSaved={onMemberSaved} />

      <MemberSitesSection member={member} locked={access.locked} />

      <div className='space-y-2'>
        <Label>{t('team.sheet.status')}</Label>
        {isInvitePending(member) ? (
          <>
            <StatusBadge status='PENDING' label={t('team.status.invited')} />
            <Button variant='outline' className='min-h-11' onClick={onResend} disabled={isResending}>
              {t('team.sheet.resendInvite')}
            </Button>
          </>
        ) : (
          <StatusBadge status={member.isActive ? 'ACTIVE' : 'INACTIVE'} />
        )}
      </div>

      <MemberApiKeysNotice member={member} />

      <MemberStatusToggle member={member} disabled={isPending || access.locked} onToggleActive={onToggleActive} />
    </div>
  )
}
