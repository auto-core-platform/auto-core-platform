import { useCallback, useState } from 'react'
import type { TFunction } from 'i18next'
import { toast } from 'sonner'

import type { LeaveRequest } from '@/api/hr'
import { canCancelLeaveBooking } from '@/features/actions/hr-actions'
import { getErrorMessage } from '@/lib/error-utils'

type CancelLeave = (
  bookingId: string,
  options: { onSuccess: () => void; onError: (error: unknown) => void },
) => void

/** Booking detail sheet state: open a booking, and cancel it when the role may. */
export function useLeaveBookingDetail({
  t,
  cancelLeave,
  setSheetOpen,
  isManager,
  employeeId,
  today,
}: {
  t: TFunction<'hr'>
  cancelLeave: CancelLeave
  setSheetOpen: (open: boolean) => void
  isManager: boolean
  employeeId: string | undefined
  today: string
}) {
  const [selectedBooking, setSelectedBooking] = useState<LeaveRequest | null>(null)

  const openBookingDetail = useCallback((booking: LeaveRequest | null) => {
    setSelectedBooking(booking)
    if (booking) setSheetOpen(true)
  }, [setSheetOpen])
  const cancelSelectedBooking = useCallback((bookingId: string) => {
    cancelLeave(bookingId, {
      onSuccess: () => setSheetOpen(false),
      onError: (error) => toast.error(getErrorMessage(error, t('leave.toast.cancelFailed'))),
    })
  }, [cancelLeave, setSheetOpen, t])
  const canCancel = selectedBooking !== null &&
    canCancelLeaveBooking(selectedBooking, isManager, employeeId, today)

  return {
    selectedBooking,
    openBookingDetail,
    onCancelBooking: canCancel ? cancelSelectedBooking : undefined,
  }
}
