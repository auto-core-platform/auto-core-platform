import { useCallback, useState } from 'react'

import type { LeaveRequest } from '@/api/hr'

/** The booking shown in the detail sheet (null = booking form); opening one also opens the sheet. */
export function useLeaveBookingDetail(setSheetOpen: (open: boolean) => void) {
  const [selectedBooking, setSelectedBooking] = useState<LeaveRequest | null>(null)
  const openBookingDetail = useCallback((booking: LeaveRequest | null) => {
    setSelectedBooking(booking)
    if (booking) setSheetOpen(true)
  }, [setSheetOpen])

  return { selectedBooking, openBookingDetail }
}
