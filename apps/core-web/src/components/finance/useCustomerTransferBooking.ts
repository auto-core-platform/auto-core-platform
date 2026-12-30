import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useRecordCustomerTransfer, type CustomerTransferInput } from '@/api/useCustomerTransfer'
import { useSingleFlight } from '@/components/workshop/use-single-flight'
import { getErrorMessage } from '@/lib/error-utils'
import { usePaymentWarnings } from './usePaymentWarnings'

/** Books a split transfer once per click and holds it while the API asks back about the date. */
export function useCustomerTransferBooking(customerId: string, onBooked: () => void) {
  const { t } = useTranslation('finance')
  const record = useRecordCustomerTransfer(customerId)
  const flight = useSingleFlight()
  const warnings = usePaymentWarnings<CustomerTransferInput>()

  const book = (input: CustomerTransferInput) => {
    if (flight.isBusy()) return
    void flight.run(async () => {
      try {
        await record.mutateAsync(input)
      } catch (error) {
        if (warnings.ask(error, input)) return
        toast.error(getErrorMessage(error, t('settlement.transfer.failed')))
        return
      }
      toast.success(t('settlement.transfer.recorded'))
      onBooked()
    })
  }

  return { book, isPending: record.isPending, warningDialog: warnings.dialog(book) }
}
