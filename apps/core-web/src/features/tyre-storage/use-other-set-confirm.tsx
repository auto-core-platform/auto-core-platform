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
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'

/** Refusals the member may overrule, with the flag that overrules each. Nothing was booked. */
const CONFIRMABLE = {
  TYRE_OUTBOUND_OTHER_SET_ASSIGNED: 'confirmOtherSet',
  TYRE_BIN_OCCUPIED: 'confirmOccupiedBin',
} as const

type Confirmation = Partial<Record<(typeof CONFIRMABLE)[keyof typeof CONFIRMABLE], true>>

function confirmationFlag(error: unknown) {
  const code = getErrorCode(error)
  return code && code in CONFIRMABLE ? CONFIRMABLE[code as keyof typeof CONFIRMABLE] : null
}

export function isConfirmRefusal(error: unknown): boolean {
  return confirmationFlag(error) !== null
}

/**
 * The server refuses a check-out of another than the assigned set (AUT-4162) and a save into an occupied bin
 * (AUT-4187): the member is asked, and a yes repeats the request with the confirmation.
 */
export function useOtherSetConfirm() {
  const { t } = useTranslation(['inventory', 'common'])
  const [open, setOpen] = useState(false)
  /** `null`: the question about the other set; a text: the bin that was taken. */
  const [binTaken, setBinTaken] = useState<string | null>(null)
  const answerRef = useRef<((confirmed: boolean) => void) | null>(null)

  const answer = (confirmed: boolean) => {
    answerRef.current?.(confirmed)
    answerRef.current = null
    setOpen(false)
  }

  const ask = (error: unknown, flag: keyof Confirmation) => {
    const bin = flag === 'confirmOccupiedBin'
    setBinTaken(bin ? getErrorMessage(error, t('inventory:tyreStorage.binOccupancy.takenTitle')) : null)
    setOpen(true)
    return new Promise<boolean>((resolve) => {
      answerRef.current = resolve
    })
  }

  /** `false`: the member said no and nothing was booked. */
  const runConfirmed = async (run: (confirmation: Confirmation) => Promise<unknown>): Promise<boolean> => {
    let confirmation: Confirmation = {}
    for (;;) {
      try {
        await run(confirmation)
        return true
      } catch (error) {
        const flag = confirmationFlag(error)
        if (!flag || confirmation[flag]) throw error
        if (!(await ask(error, flag))) return false
        confirmation = { ...confirmation, [flag]: true }
      }
    }
  }

  const dialog = (
    <AlertDialog open={open} onOpenChange={(next) => { if (!next) answer(false) }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t(binTaken ? 'inventory:tyreStorage.binOccupancy.takenTitle' : 'inventory:tyreStorage.otherSet.title')}</AlertDialogTitle>
          <AlertDialogDescription>{binTaken ?? t('inventory:tyreStorage.otherSet.body')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11">{t('common:actions.cancel')}</AlertDialogCancel>
          <AlertDialogAction className="min-h-11" onClick={() => answer(true)}>
            {t(binTaken ? 'inventory:tyreStorage.binOccupancy.confirm' : 'inventory:tyreStorage.otherSet.confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )

  return { runConfirmed, dialog }
}
