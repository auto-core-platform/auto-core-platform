import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useUndoIntake, type IntakeUndoSlot } from '@/api/workshop-intake-undo'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { buildActionDialogHref } from '@/features/actions/use-action-dialog-param'
import { isSlotTaken } from '@/features/workshop/intake-undo'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'

/** Takes the intake back; `onSlotTaken` runs instead of an error when the old time is booked by now. */
function useRunIntakeUndo() {
  const { t } = useTranslation('workshop')
  const { mutateAsync, isPending } = useUndoIntake()
  // A double click arrives before the button re-renders as disabled.
  const submitting = useRef(false)

  const run = async (orderId: string, onSlotTaken: () => void, slot?: IntakeUndoSlot): Promise<boolean> => {
    if (submitting.current) return false
    submitting.current = true
    try {
      await mutateAsync({ orderId, slot })
      toast.success(t('intakeUndo.done'))
      return true
    } catch (error: unknown) {
      if (isSlotTaken(error)) onSlotTaken()
      else toast.error(getErrorMessage(error, t('intakeUndo.failed')))
      return false
    } finally {
      submitting.current = false
    }
  }
  return { run, isPending }
}

/** Take-back on the order page; a taken time opens the picker of new ones. */
export function useIntakeUndo(orderId: string) {
  const { run, isPending } = useRunIntakeUndo()
  const [slotTaken, setSlotTaken] = useState(false)
  const close = () => setSlotTaken(false)

  return {
    orderId,
    slotTaken,
    close,
    isPending,
    undo: () => run(orderId, () => setSlotTaken(true)),
    undoTo: async (slot: IntakeUndoSlot) => {
      if (await run(orderId, () => setSlotTaken(true), slot)) close()
    },
  }
}

/** "Rückgängig" on the toast after accepting: a taken time continues on the order page. */
export function useIntakeUndoToast() {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const { run } = useRunIntakeUndo()

  return (orderId: string, stayOnPage: boolean) => ({
    label: t('intakeUndo.undoShort'),
    onClick: () => {
      const path = APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', orderId)
      const onSlotTaken = () => navigate(buildActionDialogHref(path, ENTITY_ACTION_IDS.workOrderIntakeUndo))
      void run(orderId, onSlotTaken).then((done) => {
        if (done && !stayOnPage) navigate(path)
      })
    },
  })
}
