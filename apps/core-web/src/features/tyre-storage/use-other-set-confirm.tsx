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
import { getErrorCode } from '@/lib/error-utils'

const OTHER_SET_ASSIGNED = 'TYRE_OUTBOUND_OTHER_SET_ASSIGNED'

/** The server refused a check-out because another set is assigned to the order; nothing was booked. */
export function isOtherSetRefusal(error: unknown): boolean {
  return getErrorCode(error) === OTHER_SET_ASSIGNED
}

/**
 * Check-out of another than the assigned set (AUT-4162): the server refuses, the member is asked, and a yes
 * repeats the request with `confirmOtherSet`.
 */
export function useOtherSetConfirm() {
  const { t } = useTranslation(['inventory', 'common'])
  const [open, setOpen] = useState(false)
  const answerRef = useRef<((confirmed: boolean) => void) | null>(null)

  const answer = (confirmed: boolean) => {
    answerRef.current?.(confirmed)
    answerRef.current = null
    setOpen(false)
  }

  /** `false`: the member said no and nothing was booked. */
  const runConfirmed = async (run: (confirmation: { confirmOtherSet?: true }) => Promise<unknown>): Promise<boolean> => {
    try {
      await run({})
    } catch (error) {
      if (!isOtherSetRefusal(error)) throw error
      setOpen(true)
      const confirmed = await new Promise<boolean>((resolve) => {
        answerRef.current = resolve
      })
      if (!confirmed) return false
      await run({ confirmOtherSet: true })
    }
    return true
  }

  const dialog = (
    <AlertDialog open={open} onOpenChange={(next) => { if (!next) answer(false) }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('inventory:tyreStorage.otherSet.title')}</AlertDialogTitle>
          <AlertDialogDescription>{t('inventory:tyreStorage.otherSet.body')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11">{t('common:actions.cancel')}</AlertDialogCancel>
          <AlertDialogAction className="min-h-11" onClick={() => answer(true)}>
            {t('inventory:tyreStorage.otherSet.confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )

  return { runConfirmed, dialog }
}
