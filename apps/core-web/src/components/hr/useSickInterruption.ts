import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  type SickInterruption,
  useCreateSickInterruption,
  useTeamLeave,
  useUndoSickInterruption,
} from '@/api/hr'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { getErrorMessage } from '@/lib/error-utils'
import { formatIsoDateOnly, formatNumber } from '@/lib/format'
import { approxLeaveDays } from '@/lib/hr-leave-minutes'
import { isPreviewableRange } from './LeaveBookingPreview'
import { leaveErrorInterpolation } from './leave-booking-error'
import { creditByDefault, vacationUnderSickDays } from './sick-interruption-plan'

type SickForm = { employeeId: string; startOn: string; endOn: string; note: string; leaveType: string; dayPart: string }

/** Full-day sick leave that the office books; a half day never splits a vacation. */
function isSickRange(form: SickForm): boolean {
  const halfDay = form.startOn === form.endOn && form.dayPart !== 'FULL'
  return form.leaveType === 'SICK' && !halfDay && isPreviewableRange(form.startOn, form.endOn)
}

function useSickToast(averageWorkdayMinutes: number) {
  const { t } = useTranslation('hr')
  const undo = useUndoSickInterruption()

  const revert = async (ids: SickInterruption['undo']) => {
    try {
      await undo.mutateAsync(ids)
      toast.success(t('leave.bookedToast.undone'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('leave.bookedToast.undoFailed'), leaveErrorInterpolation(error)))
    }
  }

  return (result: SickInterruption, name: string) => {
    const { startOn, endOn } = result.sickLeave
    const range = `${formatIsoDateOnly(startOn)}–${formatIsoDateOnly(endOn)}`
    const days = approxLeaveDays(result.creditedMinutes, averageWorkdayMinutes) ?? 0
    const message =
      result.creditedMinutes > 0
        ? t('leave.sick.toastCredited', { name, range, count: days, days: formatNumber(days, { maximumFractionDigits: 1 }) })
        : t('leave.sick.toast', { name, range })
    toast.success(message, { cancel: { label: t('leave.bookedToast.undo'), onClick: () => void revert(result.undo) } })
  }
}

/**
 * AUT-3088: sick leave entered over booked vacation. When it applies, the booking dialog books both in one step
 * and offers to give the vacation days back; the three-day rule only presets that choice. Office only.
 */
export function useSickInterruption(
  form: SickForm,
  options: { active: boolean; owner?: { name: string; averageWorkdayMinutes?: number }; onInterrupted: () => void },
) {
  const { t } = useTranslation('hr')
  const isOffice = can(useAccess(), 'hr.leave.create')
  const { employeeId, startOn, endOn } = form
  const relevant = options.active && isOffice && isSickRange(form)
  const teamLeave = useTeamLeave(startOn, endOn, employeeId, relevant)
  const vacation = relevant ? vacationUnderSickDays(teamLeave.data ?? [], employeeId, startOn, endOn) : null

  // A changed range or employee falls back to the rule.
  const key = `${employeeId}|${startOn}|${endOn}`
  const [choice, setChoice] = useState<{ key: string; credit: boolean } | null>(null)
  const credit = choice?.key === key ? choice.credit : creditByDefault(startOn, endOn)

  const create = useCreateSickInterruption()
  const notify = useSickToast(options.owner?.averageWorkdayMinutes ?? 0)

  return {
    applies: vacation !== null,
    employeeId,
    vacation,
    credit,
    setCredit: (next: boolean) => setChoice({ key, credit: next }),
    isPending: create.isPending,
    book: async () => {
      const note = form.note.trim()
      const result = await create.mutateAsync({ employeeId, startOn, endOn, creditVacation: credit, ...(note ? { note } : {}) })
      notify(result, options.owner?.name ?? t('leave.bookingSheet.employeeFallback'))
      options.onInterrupted()
    },
  }
}

export type SickInterruptionState = ReturnType<typeof useSickInterruption>
