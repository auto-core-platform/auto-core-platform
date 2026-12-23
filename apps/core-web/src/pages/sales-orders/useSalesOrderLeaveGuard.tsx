import { useRef, useState } from 'react'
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

/**
 * Leaving the detail page inside the app (or by reload) with lines the server does not have: a pending save is sent
 * first and the navigation waits for it. When it cannot be saved (conflict, failed save, invalid line), the user is asked.
 */
export function useSalesOrderLeaveGuard(draft: {
  /** A merged conflict waits for the user: saving on the way out is not possible. */
  held: boolean
  flush: () => Promise<boolean>
  hasUnsavedEntries: () => boolean
  discardOnLeave: () => void
}) {
  const { t } = useTranslation('sales')
  const [pending, setPending] = useState<(() => void) | null>(null)
  /** Latest navigation asked for while the save is awaited; a second tap replaces the first. */
  const requested = useRef<(() => void) | null>(null)

  const saveThenProceed = async (proceed: () => void) => {
    const waiting = requested.current !== null
    requested.current = proceed
    if (waiting) return
    const saved = await draft.flush()
    const action = requested.current
    requested.current = null
    if (saved) action()
    else setPending(() => action)
  }

  useUnsavedLeaveGuard(draft.hasUnsavedEntries, (proceed) => {
    if (draft.held) setPending(() => proceed)
    else void saveThenProceed(proceed)
  })

  return (
    <AlertDialog open={pending !== null} onOpenChange={(open) => !open && setPending(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('orders.detail.leave.title')}</AlertDialogTitle>
          <AlertDialogDescription>{t('orders.detail.leave.message')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="max-sm:min-h-11">{t('orders.detail.leave.stay')}</AlertDialogCancel>
          <AlertDialogAction
            className="max-sm:min-h-11"
            onClick={() => {
              const action = pending
              setPending(null)
              draft.discardOnLeave()
              action?.()
            }}
          >
            {t('orders.detail.leave.discard')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
