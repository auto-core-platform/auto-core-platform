import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useRecordTransferPayment, type RecordTransferInput } from '@/api/useTransferPayments'
import { useSingleFlight } from '@/components/workshop/use-single-flight'
import { getErrorMessage } from '@/lib/error-utils'
import { usePaymentWarnings } from './usePaymentWarnings'

/** Books a manual transfer once per click and holds it while the API asks back (AUT-3327). */
export function useTransferBooking(invoiceId: string, onBooked: () => void) {
  const { t } = useTranslation('finance')
  const record = useRecordTransferPayment(invoiceId)
  const flight = useSingleFlight()
  const warnings = usePaymentWarnings<RecordTransferInput>()

  const book = (input: RecordTransferInput) => {
    if (flight.isBusy()) return
    void flight.run(async () => {
      try {
        await record.mutateAsync(input)
      } catch (error) {
        if (!warnings.ask(error, input)) toast.error(getErrorMessage(error, t('settlement.transfer.failed')))
        return
      }
      toast.success(t('settlement.transfer.recorded'))
      onBooked()
    })
  }

  return { book, isPending: record.isPending, warningDialog: warnings.dialog(book) }
}
