import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  rescheduleNoticeAfterMove,
  type RescheduleNoticeTarget,
  type SavedTimes,
} from '@/components/workshop/planner/planner-reschedule-notice'
import type { MoveAppointmentTarget } from '@/features/workshop/reschedule/move-appointment'

/**
 * After the date or time was saved on the order page: confirms it and, when the start moved, holds who the
 * "Kunde informieren" dialog is about (AUT-4125).
 */
export function useAppointmentSaved(before: MoveAppointmentTarget | null) {
  const { t } = useTranslation('workshop')
  const [notice, setNotice] = React.useState<RescheduleNoticeTarget | null>(null)
  const confirm = (next: { scheduledStartAt: string; scheduledEndAt: string }, saved: SavedTimes | undefined) => {
    toast.success(t('orderPage.appointmentSaved'))
    if (!before) return
    const window = { bayId: before.bayId, startAt: next.scheduledStartAt, endAt: next.scheduledEndAt }
    setNotice(rescheduleNoticeAfterMove(before, window, saved))
  }
  return { notice, confirm, closeNotice: () => setNotice(null) }
}
