import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useUpdateWorkshopTask } from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import { getErrorMessage } from '@/lib/error-utils'
import { readOrderField, type OrderFieldConflict } from '../order-field-conflict'
import { useOrderFieldConflicts } from './useOrderFieldConflicts'

/**
 * Saves the mechanic notes of a task against the notes the edit started from (AUT-4382). A save refused because they
 * changed meanwhile is kept and offered next to the newer notes, like the order fields.
 */
export function useTaskNotesSave(order: WorkshopOrder, isLocked: boolean) {
  const { t } = useTranslation('workshop')
  const updateTask = useUpdateWorkshopTask()
  const { capture, report } = useOrderFieldConflicts(order)

  const send = async (taskId: string, mine: string, known: string): Promise<void> => {
    try {
      await updateTask.mutateAsync({ orderId: order.id, taskId, mechanicNotes: mine, expectedMechanicNotes: known })
    } catch (error) {
      if (!(await capture(error, { field: 'mechanicNotes', taskId, base: known, mine }))) throw error
    }
  }

  const showFailure = (error: unknown) => {
    toast.error(getErrorMessage(error, t('orderDetail.toast.mechanicNotesUpdateFailed')))
  }

  /** Rejects when the text is not saved and not kept elsewhere, so the editor keeps it. */
  const save = async (taskId: string, next: string, knownValue?: string): Promise<void> => {
    const current = readOrderField(order, 'mechanicNotes', taskId) ?? ''
    const known = knownValue ?? current
    if (isLocked || next === known || next === current) return
    try {
      await send(taskId, next, known)
    } catch (error) {
      showFailure(error)
      throw error
    }
  }

  /** Saves the chosen text over the newer notes; if that fails, the choice comes back with the text. */
  const resolve = async (conflict: OrderFieldConflict, value: string): Promise<void> => {
    try {
      await send(conflict.taskId ?? '', value, conflict.theirs ?? '')
    } catch (error) {
      showFailure(error)
      report({ ...conflict, mine: value, base: conflict.theirs })
    }
  }

  return { save, resolve }
}
