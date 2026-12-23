import { useTranslation } from 'react-i18next'

import { isOwnAccount } from '@/access/team-member-access'
import { useAuth } from '@/auth/AuthProvider'
import { formatTenantMemberRole } from '@/lib/i18n'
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

type RemoveMembershipDialogProps = {
  member: { userId: string; email: string; name: string; role: string } | null
  siteName: string | undefined
  onClose: () => void
  onConfirm: (userId: string) => void
}

export function RemoveMembershipDialog({ member, siteName, onClose, onConfirm }: RemoveMembershipDialogProps) {
  const { t } = useTranslation('settings')
  const name = member?.name
  const ownEmail = useAuth().user?.email
  const bodyKey = member && isOwnAccount(member.email, ownEmail) ? 'sites.removeDialog.selfBody' : 'sites.removeDialog.body'

  return (
    <AlertDialog open={member !== null} onOpenChange={(next) => (next ? undefined : onClose())}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('sites.removeDialog.title', { name })}</AlertDialogTitle>
          <AlertDialogDescription>
            {t(bodyKey, { name, site: siteName })}
          </AlertDialogDescription>
          {member ? (
            <p className="text-sm text-muted-foreground">
              {t('sites.removeDialog.role', { role: formatTenantMemberRole(member.role) })}
            </p>
          ) : null}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('sites.dialog.cancel')}</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              if (member) onConfirm(member.userId)
              onClose()
            }}
          >
            {t('sites.removeDialog.confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
