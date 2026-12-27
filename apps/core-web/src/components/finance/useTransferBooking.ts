import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { PaymentCancelledError, PaymentDeliveryError } from '@/api/payment-delivery'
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
      let confirmed: boolean | undefined
      try {
        const result = await record.mutateAsync(input)
        confirmed = result?.confirmedAfterLostReply
      } catch (error) {
        // Withdrawn by the user; the notice already said so.
        if (error instanceof PaymentCancelledError || warnings.ask(error, input)) return
        toast.error(
          error instanceof PaymentDeliveryError ? t(error.i18nKey) : getErrorMessage(error, t('settlement.transfer.failed')),
        )
        return
      }
      toast.success(t(confirmed ? 'settlement.delivery.confirmed' : 'settlement.transfer.recorded'))
      onBooked()
    })
  }

  return {
    book,
    isPending: record.isPending,
    phase: record.phase,
    cancelQueued: record.cancelQueued,
    warningDialog: warnings.dialog(book),
  }
}
