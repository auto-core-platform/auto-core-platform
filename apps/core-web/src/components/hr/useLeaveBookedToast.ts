import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { type LeaveRequest, useCancelLeave } from '@/api/hr'
import { getErrorMessage } from '@/lib/error-utils'
import { formatIsoDateOnly, formatNumber } from '@/lib/format'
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
    const params = { name: owner?.name ?? t('leave.bookingSheet.employeeFallback'), range, charged }
    const message = booking.status === 'REQUESTED' ? t('leave.bookedToast.requested', params) : t('leave.bookedToast.message', params)
    toast.success(message, {
      action: onShowMonth
        ? { label: t('leave.bookedToast.show'), onClick: () => onShowMonth(booking.startOn.slice(0, 7)) }
        : undefined,
      cancel: { label: t('leave.bookedToast.undo'), onClick: () => void undo(booking.id) },
    })
  }
}
