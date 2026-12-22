import { AlertTriangle } from 'lucide-react'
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
import type { invoiceNumberJump } from './settings-finance-invoice-number'

/** Asks before the next invoice number skips many numbers, showing the old and the new one (AUT-3469). */
export function InvoiceNumberJumpDialog({
  jump,
  onCancel,
  onConfirm,
}: {
  jump: ReturnType<typeof invoiceNumberJump>
  onCancel: () => void
  onConfirm: () => void
}) {
  const { t } = useTranslation(['settings', 'common'])

  return (
    <AlertDialog open={jump !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-warning" />
            {t('finance.jumpDialog.title')}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t('finance.jumpDialog.skipped', { skipped: jump?.skipped })}
          </AlertDialogDescription>
          <AlertDialogDescription className="font-medium text-foreground">
            {t('finance.jumpDialog.change', { from: jump?.from, to: jump?.to })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11">{t('common:actions.cancel')}</AlertDialogCancel>
          <AlertDialogAction className="min-h-11" onClick={onConfirm}>
            {t('finance.jumpDialog.confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
