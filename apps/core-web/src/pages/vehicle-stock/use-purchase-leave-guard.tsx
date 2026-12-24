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

export function PurchaseLeaveDialog({
  open,
  reason,
  onCancel,
  onDiscard,
  namespace = 'vehicleStock',
}: {
  open: boolean
  /** Why saving failed; shown below the standard text. */
  reason?: string | null
  onCancel: () => void
  onDiscard: () => void
  /** Namespace holding the leave texts: `purchase.leave.*` in vehicleStock, `leaveGuard.*` in settings. */
  namespace?: 'vehicleStock' | 'settings'
}) {
  const { t: translate } = useTranslation(namespace)
  const t = (key: 'title' | 'body' | 'stay' | 'discard') =>
    namespace === 'settings' ? translate(`leaveGuard.${key}`) : translate(`purchase.leave.${key}`)
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('title')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('body')}
            {reason ? <span className="mt-2 block text-destructive">{reason}</span> : null}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="max-sm:min-h-11">{t('stay')}</AlertDialogCancel>
          <AlertDialogAction className="max-sm:min-h-11" onClick={onDiscard}>
            {t('discard')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
