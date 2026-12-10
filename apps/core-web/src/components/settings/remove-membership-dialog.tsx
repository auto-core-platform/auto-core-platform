import { useTranslation } from 'react-i18next'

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
  member: { userId: string; name: string } | null
  siteName: string | undefined
  onClose: () => void
  onConfirm: (userId: string) => void
}

export function RemoveMembershipDialog({ member, siteName, onClose, onConfirm }: RemoveMembershipDialogProps) {
  const { t } = useTranslation('settings')
  const name = member?.name

  return (
    <AlertDialog open={member !== null} onOpenChange={(next) => (next ? undefined : onClose())}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('sites.removeDialog.title', { name })}</AlertDialogTitle>
          <AlertDialogDescription>{t('sites.removeDialog.body', { name, site: siteName })}</AlertDialogDescription>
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
