import { useTranslation } from 'react-i18next'

import type { TenantMember, TenantMemberRole } from '@/api/tenant-members'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { SheetFooter } from '@/components/ui/sheet'
import { formatTenantMemberRole } from '@/lib/i18n'

import { MemberSitesSection } from './MemberSitesSection'
import { getDisplayName, getSelectableRoles, type TeamMemberAccess } from '@/access/team-member-access'

export function isInvitePending(member: TenantMember) {
  return member.isActive && member.invitationStatus === 'INVITED'
}

type TeamMemberSheetContentProps = {
  member: TenantMember
  access: TeamMemberAccess
  callerRole: string | undefined
  isPending: boolean
  onRoleChange: (role: TenantMemberRole) => void
  onToggleActive: () => void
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

      <div className='space-y-2'>
        <Label>{t('team.sheet.role')}</Label>
        <Select
          value={member.role}
          disabled={isPending || access.locked}
          onValueChange={(nextRole) => onRoleChange(nextRole as TenantMemberRole)}
        >
          <SelectTrigger aria-label={t('team.sheet.roleAria')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {getSelectableRoles(callerRole, member.role).map((role) => (
              <SelectItem key={role} value={role}>
                {formatTenantMemberRole(role)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {access.lockReason ? (
          <p className='text-sm text-muted-foreground' data-testid='team-member-lock-hint'>
            {t(`team.sheet.lock.${access.lockReason}`)}
          </p>
        ) : null}
      </div>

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

      <SheetFooter>
        <Button
          variant={member.isActive ? 'destructive' : 'default'}
          onClick={onToggleActive}
          disabled={isPending || access.locked}
        >
          {member.isActive ? t('team.sheet.deactivate') : t('team.sheet.reactivate')}
        </Button>
      </SheetFooter>
    </div>
  )
}
