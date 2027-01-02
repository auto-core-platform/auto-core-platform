import * as React from 'react'
import { useTranslation } from 'react-i18next'

import type { TenantMember, TenantMemberRole } from '@/api/tenant-members'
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
import { Button, buttonVariants } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { SheetFooter } from '@/components/ui/sheet'
import { formatTenantMemberRole } from '@/lib/i18n'

import { getDisplayName, getSelectableRoles, type TeamMemberAccess } from '@/access/team-member-access'

import { hasRolesBesideColumn, memberRoleLabel } from './member-role-label'

type ConfirmDialogProps = {
  open: boolean
  title: string
  body: string
  confirmLabel: string
  destructive?: boolean
  onClose: () => void
  onConfirm: () => void
}

function MemberConfirmDialog({ open, title, body, confirmLabel, destructive, onClose, onConfirm }: ConfirmDialogProps) {
  const { t } = useTranslation('settings')
  return (
    <AlertDialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className='min-h-11'>{t('team.sheet.cancel')}</AlertDialogCancel>
          <AlertDialogAction
            className={destructive ? buttonVariants({ variant: 'destructive', className: 'min-h-11' }) : 'min-h-11'}
            onClick={onConfirm}>
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

type RoleFieldProps = {
  member: TenantMember
  access: TeamMemberAccess
  callerRole: string | undefined
  isPending: boolean
  onRoleChange: (role: TenantMemberRole, replaceRoles?: boolean) => void
}

/** The role is only a draft until "Rolle speichern" is confirmed. */
export function MemberRoleField({ member, access, callerRole, isPending, onRoleChange }: RoleFieldProps) {
  const { t } = useTranslation('settings')
  const [draftRole, setDraftRole] = React.useState<TenantMemberRole | null>(null)
  const [confirmOpen, setConfirmOpen] = React.useState(false)
  // With custom or several roles no single role is "the current one": every choice replaces them all.
  const replaces = hasRolesBesideColumn(member)
  const pendingRole = replaces || draftRole !== member.role ? draftRole : null
  const from = replaces ? memberRoleLabel(member, t) : formatTenantMemberRole(member.role)

  const confirm = () => {
    setConfirmOpen(false)
    if (!pendingRole) return
    setDraftRole(null)
    if (replaces) onRoleChange(pendingRole, true)
    else onRoleChange(pendingRole)
  }

  return (
    <div className='space-y-2'>
      <Label>{t('team.sheet.role')}</Label>
      <Select
        value={pendingRole ?? (replaces ? '' : member.role)}
        disabled={isPending || access.locked}
        onValueChange={(nextRole) => setDraftRole(nextRole as TenantMemberRole)}
      >
        <SelectTrigger aria-label={t('team.sheet.roleAria')}>
          <SelectValue placeholder={t('team.sheet.roleChange.choose')} />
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
        <Button className='min-h-11' disabled={isPending} onClick={() => setConfirmOpen(true)}>
          {t('team.sheet.saveRole')}
        </Button>
      ) : null}
      {access.lockReason ? (
        <p className='text-sm text-muted-foreground' data-testid='team-member-lock-hint'>
          {t(`team.sheet.lock.${access.lockReason}`)}
        </p>
      ) : null}
      <MemberConfirmDialog
        open={confirmOpen}
        title={t('team.sheet.roleChange.title')}
        body={t(replaces ? 'team.sheet.roleChange.replaceBody' : 'team.sheet.roleChange.body', {
          name: getDisplayName(member),
          from,
          to: pendingRole ? formatTenantMemberRole(pendingRole) : '',
        })}
        confirmLabel={t('team.sheet.roleChange.confirm')}
        onClose={() => setConfirmOpen(false)}
        onConfirm={confirm}
      />
    </div>
  )
}

type ToggleProps = {
  member: TenantMember
  disabled: boolean
  onToggleActive: () => void
}

/** Deactivating asks first; reactivating is harmless and acts directly. */
export function MemberStatusToggle({ member, disabled, onToggleActive }: ToggleProps) {
  const { t } = useTranslation('settings')
  const [confirmOpen, setConfirmOpen] = React.useState(false)

  return (
    <SheetFooter className='mt-8'>
      <Button
        variant={member.isActive ? 'destructive' : 'default'}
        className='min-h-11'
        onClick={member.isActive ? () => setConfirmOpen(true) : onToggleActive}
        disabled={disabled}
      >
        {member.isActive ? t('team.sheet.deactivate') : t('team.sheet.reactivate')}
      </Button>
      <MemberConfirmDialog
        open={confirmOpen}
        title={t('team.sheet.deactivateDialog.title', { name: getDisplayName(member) })}
        body={t('team.sheet.deactivateDialog.body')}
        confirmLabel={t('team.sheet.deactivateDialog.confirm')}
        destructive
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => {
          setConfirmOpen(false)
          onToggleActive()
        }}
      />
    </SheetFooter>
  )
}
