import { useRef } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useReopenCancelledOrder, type ReopenConflicts } from '@/api/workshop'
import { getErrorMessage } from '@/lib/error-utils'
import { formatQuantity } from '@/lib/format/display'

/** One line per thing that did not come back with the order. */
export function reopenConflictLines(t: TFunction<'workshop'>, conflicts: ReopenConflicts): string[] {
  const lines: string[] = []
  if (conflicts.bayName !== null) lines.push(t('cancelUndo.bayTaken', { bay: conflicts.bayName }))
  if (conflicts.appointmentPast) lines.push(t('cancelUndo.appointmentPast'))
  for (const part of conflicts.parts) {
    lines.push(t('cancelUndo.partMissing', { quantity: formatQuantity(part.quantity), part: part.description }))
  }
  if (conflicts.estimateWithdrawn) lines.push(t('cancelUndo.estimateWithdrawn'))
  if (conflicts.customerNotified) lines.push(t('cancelUndo.customerNotified'))
  return lines
}

/** AUT-4028: takes a cancellation back, from the toast or the status menu. */
export function useReopenCancelled() {
  const { t } = useTranslation('workshop')
  const { mutateAsync } = useReopenCancelledOrder()
  const submitting = useRef(false)

  return async (orderId: string) => {
    if (submitting.current) return
    submitting.current = true
    try {
      const { conflicts } = await mutateAsync(orderId)
      const lines = reopenConflictLines(t, conflicts)
      if (lines.length === 0) toast.success(t('cancelUndo.done'))
      // Stays until closed: these points need work.
      else toast.warning(t('cancelUndo.doneWithConflicts'), { description: lines.join(' · '), duration: Infinity, closeButton: true })
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('cancelUndo.failed')))
    } finally {
      submitting.current = false
    }
  }
}
