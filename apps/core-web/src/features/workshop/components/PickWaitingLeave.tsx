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
import { useUnsavedLeaveGuard } from '@/hooks/useUnsavedLeaveGuard'
import type { PickWaiting } from '@/features/workshop/use-pick-waiting'

/** Mounted only while a booking waits, so an idle drawer never takes part in the page's leave guards. */
function PickWaitingGuard({ waiting }: { waiting: PickWaiting }) {
  useUnsavedLeaveGuard(waiting.isHolding, waiting.askToLeave)
  return null
}

/**
 * AUT-4083: asks before the drawer or the page is left while a booking waits. Its texts come from `workshop`, which is
 * loaded with the drawer: a lazy namespace could no longer be fetched without network.
 */
export function PickWaitingLeave({ waiting }: { waiting: PickWaiting }) {
  const { t } = useTranslation('workshop')
  return (
    <>
      {waiting.isWaiting ? <PickWaitingGuard waiting={waiting} /> : null}
      <AlertDialog open={waiting.isAskingToLeave} onOpenChange={(next) => !next && waiting.stay()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('pick.drawer.leaveTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('pick.drawer.leaveBody')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('pick.drawer.keepWaiting')}</AlertDialogCancel>
            <AlertDialogAction onClick={waiting.discard}>{t('pick.drawer.leaveDiscard')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
