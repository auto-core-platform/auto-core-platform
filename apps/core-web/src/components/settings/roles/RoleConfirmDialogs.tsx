import { useTranslation } from 'react-i18next'

import type { TenantRoleMember } from '@/api/tenant-roles'
import { getDisplayName } from '@/access/team-member-access'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { buttonVariants } from '@/components/ui/button'

import { permissionLabel } from './permission-areas'

function ChangedPermissions({ title, ids }: { title: string; ids: readonly string[] }) {
  const { i18n } = useTranslation()
  if (ids.length === 0) return null
  return (
    <div>
      <p className='text-sm font-medium'>{title}</p>
      <ul className='text-sm text-muted-foreground'>
        {ids.map((id) => (
          <li key={id}>{permissionLabel(id, i18n.language)}</li>
        ))}
      </ul>
    </div>
  )
}

/** ADR-0034 §6: a role edit names the affected members and permissions before it is applied. */
export function AffectedMembersDialog({
  members,
  added,
  removed,
  onClose,
  onConfirm,
}: {
  /** Null keeps the dialog closed. */
  members: readonly TenantRoleMember[] | null
  added: readonly string[]
  removed: readonly string[]
  onClose: () => void
  onConfirm: () => void
}) {
  const { t } = useTranslation(['settings', 'common'])
  return (
    <AlertDialog open={members !== null} onOpenChange={(next) => (next ? undefined : onClose())}>
      <AlertDialogContent aria-describedby={undefined}>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('team.roles.confirm.title', { count: members?.length ?? 0 })}</AlertDialogTitle>
        </AlertDialogHeader>
        <div className='max-h-[50vh] space-y-3 overflow-y-auto'>
          <ul aria-label={t('team.roles.confirm.members')} className='space-y-1 text-sm'>
            {(members ?? []).map((member) => (
              <li key={member.memberId} className='break-words'>
                <span className='font-medium'>{getDisplayName(member)}</span>
                {getDisplayName(member) === member.email ? null : (
                  <span className='text-muted-foreground'> · {member.email}</span>
                )}
                {member.isActive ? null : (
                  <span className='text-muted-foreground'> · {t('team.search.inactive')}</span>
                )}
              </li>
            ))}
          </ul>
          <ChangedPermissions title={t('team.roles.confirm.added')} ids={added} />
          <ChangedPermissions title={t('team.roles.confirm.removed')} ids={removed} />
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel className='min-h-11'>{t('common:actions.cancel')}</AlertDialogCancel>
          <AlertDialogAction className='min-h-11' onClick={onConfirm}>
            {t('team.roles.confirm.apply')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function ArchiveRoleDialog({
  open,
  name,
  onClose,
  onConfirm,
}: {
  open: boolean
  name: string
  onClose: () => void
  onConfirm: () => void
}) {
  const { t } = useTranslation(['settings', 'common'])
  return (
    <AlertDialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <AlertDialogContent aria-describedby={undefined}>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('team.roles.archive.title', { name })}</AlertDialogTitle>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className='min-h-11'>{t('common:actions.cancel')}</AlertDialogCancel>
          <AlertDialogAction
            className={buttonVariants({ variant: 'destructive', className: 'min-h-11' })}
            onClick={onConfirm}
          >
            {t('team.roles.archive.confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
