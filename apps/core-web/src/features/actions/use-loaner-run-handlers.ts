import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { useCancelLoanerBooking, useNoShowLoanerBooking } from '@/api/loaner-vehicles'
import { runCancelLoanerBooking, runMarkLoanerNoShow } from './loaner-actions'

/** Cancel and no-show of a loaner booking through the same mutations and toasts as the loaner page. */
export function useLoanerRunHandlers() {
  const { t } = useTranslation('workshop')
  const cancelLoaner = useCancelLoanerBooking()
  const noShowLoaner = useNoShowLoanerBooking()

  const cancelLoanerBooking = useCallback(
    async (bookingId: string) => {
      await runCancelLoanerBooking(bookingId, cancelLoaner.mutateAsync, t)
    },
    [cancelLoaner, t],
  )
  const markLoanerNoShow = useCallback(
    async (bookingId: string) => {
      await runMarkLoanerNoShow(bookingId, noShowLoaner.mutateAsync, t)
    },
    [noShowLoaner, t],
  )
  return { cancelLoanerBooking, markLoanerNoShow }
}
