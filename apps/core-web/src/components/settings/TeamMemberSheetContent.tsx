import * as React from 'react'
import { useTranslation } from 'react-i18next'

import type { TenantMember, TenantMemberRole } from '@/api/tenant-members'
import { StatusBadge } from '@/components/status/StatusBadge'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { SheetFooter } from '@/components/ui/sheet'
import { formatTenantMemberRole } from '@/lib/i18n'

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

type ConfirmDialogProps = {
  open: boolean
  title: string
  body: string
  confirmLabel: string
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}

function MemberConfirmDialog({ open, title, body, confirmLabel, onOpenChange, onConfirm }: ConfirmDialogProps) {
  const { t } = useTranslation('settings')
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className='min-h-11'>{t('team.sheet.cancel')}</AlertDialogCancel>
          <AlertDialogAction className='min-h-11' onClick={onConfirm}>
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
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
  const [draftRole, setDraftRole] = React.useState<TenantMemberRole | null>(null)
  const [confirm, setConfirm] = React.useState<'role' | 'deactivate' | null>(null)
  const pendingRole = draftRole && draftRole !== member.role ? draftRole : null
  const name = getDisplayName(member)

  return (
    <div className='space-y-6'>
      <div className='space-y-1'>
        <p className='text-sm font-medium text-foreground'>{getDisplayName(member)}</p>
        <p className='text-sm text-muted-foreground'>{member.email}</p>
      </div>

      <div className='space-y-2'>
        <Label>{t('team.sheet.role')}</Label>
        <Select
          value={pendingRole ?? member.role}
          disabled={isPending || access.locked}
          onValueChange={(nextRole) => setDraftRole(nextRole as TenantMemberRole)}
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
        {pendingRole ? (
          <Button className='min-h-11' disabled={isPending} onClick={() => setConfirm('role')}>
            {t('team.sheet.saveRole')}
          </Button>
        ) : null}
        {access.lockReason ? (
          <p className='text-sm text-muted-foreground' data-testid='team-member-lock-hint'>
            {t(`team.sheet.lock.${access.lockReason}`)}
          </p>
        ) : null}
      </div>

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

      <SheetFooter className='mt-8'>
        <Button
          variant={member.isActive ? 'destructive' : 'default'}
          className='min-h-11'
          onClick={member.isActive ? () => setConfirm('deactivate') : onToggleActive}
          disabled={isPending || access.locked}
        >
          {member.isActive ? t('team.sheet.deactivate') : t('team.sheet.reactivate')}
        </Button>
      </SheetFooter>

      <MemberConfirmDialog
        open={confirm === 'role'}
        title={t('team.sheet.roleChange.title')}
        body={t('team.sheet.roleChange.body', {
          name,
          from: formatTenantMemberRole(member.role),
          to: pendingRole ? formatTenantMemberRole(pendingRole) : '',
        })}
        confirmLabel={t('team.sheet.roleChange.confirm')}
        onOpenChange={(open) => !open && setConfirm(null)}
        onConfirm={() => {
          setConfirm(null)
          if (pendingRole) onRoleChange(pendingRole)
        }}
      />
      <MemberConfirmDialog
        open={confirm === 'deactivate'}
        title={t('team.sheet.deactivateDialog.title', { name })}
        body={t('team.sheet.deactivateDialog.body')}
        confirmLabel={t('team.sheet.deactivateDialog.confirm')}
        onOpenChange={(open) => !open && setConfirm(null)}
        onConfirm={() => {
          setConfirm(null)
          onToggleActive()
        }}
      />
    </div>
  )
}
