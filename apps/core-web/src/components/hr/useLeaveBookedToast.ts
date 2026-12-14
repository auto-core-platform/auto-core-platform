import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { type LeaveRequest, useCancelLeave } from '@/api/hr'
import { getErrorMessage } from '@/lib/error-utils'
import { formatIsoDateOnly, formatNumber } from '@/lib/format'
import { deductsLeave, leaveTypeLabelKey } from '@/components/hr/leave-type'
import { approxLeaveDays } from '@/lib/hr-leave-minutes'

type ToastEmployee = { id: string; name: string; averageWorkdayMinutes?: number }

/** Success toast after booking: employee, range and charged days, with "show month" and "undo". */
export function useLeaveBookedToast(employees: ToastEmployee[], onShowMonth?: (month: string) => void) {
  const { t } = useTranslation('hr')
  const cancelLeave = useCancelLeave()

  const undo = async (id: string) => {
    try {
      await cancelLeave.mutateAsync({ id })
      toast.success(t('leave.bookedToast.undone'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('leave.bookedToast.undoFailed')))
    }
  }

  return (booking: LeaveRequest) => {
    const owner = employees.find((employee) => employee.id === booking.employeeId)
    const days = approxLeaveDays(booking.minutesCharged ?? 0, owner?.averageWorkdayMinutes ?? 0)
    const range = `${formatIsoDateOnly(booking.startOn)}–${formatIsoDateOnly(booking.endOn)}`
    const charged =
      days === null
        ? t('leaveMinutes.min', { count: booking.minutesCharged ?? 0 })
        : t('leaveMinutes.days', { count: days, days: formatNumber(days, { maximumFractionDigits: 1 }) })
    const name = owner?.name ?? t('leave.bookingSheet.employeeFallback')
    const message = !deductsLeave(booking.leaveType)
      ? t('leave.bookedToast.messageOther', { type: t(leaveTypeLabelKey(booking.leaveType)), name, range })
      : booking.status === 'REQUESTED'
        ? t('leave.bookedToast.requested', { name, range, charged })
        : t('leave.bookedToast.message', { name, range, charged })
    toast.success(message, {
      action: onShowMonth
        ? { label: t('leave.bookedToast.show'), onClick: () => onShowMonth(booking.startOn.slice(0, 7)) }
        : undefined,
      cancel: { label: t('leave.bookedToast.undo'), onClick: () => void undo(booking.id) },
    })
  }
}
