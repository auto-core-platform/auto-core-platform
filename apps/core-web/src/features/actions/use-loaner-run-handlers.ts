import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useCancelLoanerBooking, useNoShowLoanerBooking, useRepairLoanerDamages } from '@/api/loaner-vehicles'
import { getErrorMessage } from '@/lib/error-utils'
import { runCancelLoanerBooking, runMarkLoanerNoShow } from './loaner-actions'

/** Cancel and no-show of a loaner booking through the same mutations and toasts as the loaner page. */
export function useLoanerRunHandlers() {
  const { t } = useTranslation('workshop')
  const cancelLoaner = useCancelLoanerBooking()
  const noShowLoaner = useNoShowLoanerBooking()
  const repairDamages = useRepairLoanerDamages()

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
  const repairLoanerDamages = useCallback(
    async (vehicleId: string, damageIds: string[], release: boolean) => {
      try {
        await repairDamages.mutateAsync({ id: vehicleId, data: { damageIds, release } })
        toast.success(t(release ? 'loaner.damage.released' : 'loaner.damage.repairSaved'))
      } catch (error) {
        toast.error(getErrorMessage(error, t('loaner.damage.repairFailed')))
      }
    },
    [repairDamages, t],
  )
  return { cancelLoanerBooking, markLoanerNoShow, repairLoanerDamages }
}
