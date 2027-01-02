import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useUpdateWorkshopOrderNotes } from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import { useAccess } from '@/access/use-access'
import { toastSuccessWithUndo } from '@/lib/toast-actions'
import { useOptimisticFieldSave } from '@/features/interaction/use-optimistic-field-save'
import { canUndoWorkshopOrderNotes } from '@/features/interaction/can-undo-workshop-order-notes'
import { registerWorkshopOrderNotesUndo } from '@/features/interaction/workshop-order-notes-undo-registration'
import { useRunWorkshopOrderNotesUndo } from '@/features/interaction/use-run-workshop-order-notes-undo'
import { readOrderField, type OrderFieldConflict } from '../order-field-conflict'
import { useOrderFieldConflicts } from './useOrderFieldConflicts'
import { useTaskNotesSave } from './useTaskNotesSave'

type OrderField = 'notes' | 'workshopNote' | 'reportedIssue'

/** `known` is the value the edit started from; a repeated save sends the same one again (AUT-4018). */
type TextEdit = { text: string; known: string }

const EXPECTED_KEYS = {
  notes: 'expectedNotes',
  workshopNote: 'expectedWorkshopNote',
  reportedIssue: 'expectedReportedIssue',
} as const

const SAVED_TOAST_KEYS = {
  workshopNote: 'orderDetail.toast.workshopNoteSaved',
  reportedIssue: 'orderDetail.toast.reportedIssueSaved',
} as const

const FAILED_TOAST_KEYS = {
  notes: 'orderDetail.toast.notesSaveFailed',
  workshopNote: 'orderDetail.toast.workshopNoteSaveFailed',
  reportedIssue: 'orderDetail.toast.reportedIssueSaveFailed',
} as const

/** Order-level saves (internal notes, workshop note, reported issue) and the job card PDF. Saves are ignored once the order is invoiced. */
export function useWorkshopOrderActions(order: WorkshopOrder, isLocked: boolean) {
  const { t } = useTranslation('workshop')
  const updateOrder = useUpdateWorkshopOrderNotes()
  const access = useAccess()
  const runNotesUndo = useRunWorkshopOrderNotesUndo()
  const { conflicts, capture, close } = useOrderFieldConflicts(order)
  const taskNotes = useTaskNotesSave(order, isLocked)
  const { saveField, failures, retry, dismiss } = useOptimisticFieldSave<OrderField, TextEdit>({
    keepKey: `workshop-order:${order.id}`,
    save: async (field, { text: value, known }) => {
      try {
        const updated = await updateOrder.mutateAsync({ id: order.id, [field]: value, [EXPECTED_KEYS[field]]: known })
        return { updated, previousNotes: known || null, text: value }
      } catch (error) {
        if (await capture(error, { field, base: known, mine: value })) return null
        throw error
      }
    },
    isOptimistic: () => true,
    successMessage: t('orderDetail.toast.reportedIssueSaved'),
    // Undo needs the committed version, so its toast follows the confirmed save, never the optimistic display.
    onSaved: (result, field) => {
      if (!result) return
      const { updated, previousNotes, text } = result as { updated: WorkshopOrder; previousNotes: string | null; text: string }
      if (field === 'workshopNote') {
        const undo = () => void saveField('workshopNote', { text: previousNotes ?? '', known: text })
        return void toastSuccessWithUndo(t(SAVED_TOAST_KEYS[field]), t('orderDetail.undoNotes.action'), undo)
      }
      if (field !== 'notes') return void toast.success(t(SAVED_TOAST_KEYS[field]))
      if (!canUndoWorkshopOrderNotes(access) || !updated.updatedAt) {
        return void toast.success(t('orderDetail.toast.notesSaved'))
      }
      registerWorkshopOrderNotesUndo({ orderId: order.id, previousNotes, expectedUpdatedAt: updated.updatedAt })
      toastSuccessWithUndo(t('orderDetail.toast.notesSaved'), t('orderDetail.undoNotes.action'), () => {
        void runNotesUndo(order.id)
      })
    },
    failureMessage: (field) => t(FAILED_TOAST_KEYS[field]),
  })

  const saveText = async (field: OrderField, next: string, knownValue?: string) => {
    const current = readOrderField(order, field) ?? ''
    const known = knownValue ?? current
    // Unchanged here (even if somebody else changed it meanwhile) or already stored: nothing to send.
    if (isLocked || next === known || next === current) return
    await saveField(field, { text: next, known })
  }

  const saveNotes = (nextNotes: string, knownValue?: string) => saveText('notes', nextNotes, knownValue)

  const saveWorkshopNote = (nextNote: string, knownValue?: string) => saveText('workshopNote', nextNote, knownValue)

  const saveReportedIssue = (nextIssue: string, knownValue?: string) => saveText('reportedIssue', nextIssue, knownValue)

  const sendPriority = async (next: WorkshopOrder['priority'], known: WorkshopOrder['priority']) => {
    try {
      await updateOrder.mutateAsync({ id: order.id, priority: next, expectedPriority: known })
      toast.success(t('orderDetail.toast.prioritySaved'))
    } catch (error) {
      const edit = { field: 'priority' as const, base: known ?? null, mine: next ?? null }
      if (!(await capture(error, edit))) toast.error(t('orderDetail.toast.prioritySaveFailed'))
    }
  }

  /** AUT-1938: a deliberate choice; null clears it so the order shows no badge again. */
  const savePriority = async (next: WorkshopOrder['priority']) => {
    const known = order.priority ?? null
    if (isLocked || next === known) return
    await sendPriority(next, known)
  }

  const sendPickup = async (next: string | null, known: string | null) => {
    try {
      await updateOrder.mutateAsync({ id: order.id, pickupPromisedAt: next, expectedPickupPromisedAt: known })
      toast.success(t('orderDetail.conflict.saved'))
    } catch (error) {
      const edit = { field: 'pickupPromisedAt' as const, base: known, mine: next }
      if (!(await capture(error, edit))) toast.error(t('orderHeader.pickup.saveFailed'))
    }
  }

  /** `value` is saved over their version; undefined keeps their version. */
  const resolveConflict = (conflict: OrderFieldConflict, value: string | null | undefined) => {
    close(conflict)
    if (value === undefined || isLocked) return
    if (conflict.field === 'mechanicNotes') return void taskNotes.resolve(conflict, value ?? '')
    if (conflict.field === 'pickupPromisedAt') {
      void sendPickup(value, conflict.theirs)
      return
    }
    if (conflict.field === 'priority') {
      void sendPriority(value as WorkshopOrder['priority'], conflict.theirs as WorkshopOrder['priority'])
      return
    }
    void saveField(conflict.field, { text: value ?? '', known: conflict.theirs ?? '' })
  }

  return { saveTaskNotes: taskNotes.save, saveNotes, saveWorkshopNote, saveReportedIssue, savePriority, runNotesUndo, failures, retry, dismiss, conflicts, resolveConflict }
}
