import { useTranslation } from 'react-i18next'

import { buttonVariants } from '@/components/ui/button'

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

export type BayDeleteRequest = { id: string; name: string }

type BayDeleteDialogProps = {
  request: BayDeleteRequest | null
  onConfirm: (request: BayDeleteRequest) => void
  onCancel: () => void
}

/** AUT-2151: asks before an inactive bay is deleted permanently. */
export function BayDeleteDialog({ request, onConfirm, onCancel }: BayDeleteDialogProps) {
  const { t } = useTranslation(['settings', 'common'])

  return (
    <AlertDialog open={request !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('bays.deleteConfirm.title')}</AlertDialogTitle>
          <AlertDialogDescription>
            {request ? t('bays.deleteConfirm.question', { name: request.name }) : null}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('common:actions.cancel')}</AlertDialogCancel>
          <AlertDialogAction
            className={buttonVariants({ variant: 'destructive' })}
            onClick={() => request && onConfirm(request)}>
            {t('bays.deleteConfirm.confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
