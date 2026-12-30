import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { PaymentCancelledError, PaymentDeliveryError } from '@/api/payment-delivery'
import { useRecordCustomerTransfer, type CustomerTransferInput } from '@/api/useCustomerTransfer'
import { useSingleFlight } from '@/components/workshop/use-single-flight'
import { getErrorMessage } from '@/lib/error-utils'
import { usePaymentWarnings } from './usePaymentWarnings'

/**
 * Books a split transfer once per click and holds it while the API asks back about the date. A sent
 * transfer without a usable answer stays `unresolved`: exactly that request is sent again (AUT-3340).
 */
export function useCustomerTransferBooking(customerId: string, onHold: (held: boolean) => void, onBooked: () => void) {
  const { t } = useTranslation('finance')
  const record = useRecordCustomerTransfer(customerId)
  const flight = useSingleFlight()
  const warnings = usePaymentWarnings<CustomerTransferInput>()
  const [unresolved, setUnresolved] = useState<CustomerTransferInput | null>(null)

  const release = () => {
    setUnresolved(null)
    onHold(false)
  }

  const fail = (error: unknown, input: CustomerTransferInput) => {
    if (error instanceof PaymentDeliveryError) {
      setUnresolved(input)
      toast.error(t(error.i18nKey))
      return
    }
    // Withdrawn while waiting for the network; an earlier unresolved attempt stays unresolved.
    if (error instanceof PaymentCancelledError) {
      if (!unresolved) release()
      return
    }
    release()
    if (!warnings.ask(error, input)) toast.error(getErrorMessage(error, t('settlement.transfer.failed')))
  }

  const book = (input: CustomerTransferInput) => {
    if (flight.isBusy()) return
    void flight.run(async () => {
      onHold(true)
      let confirmed: boolean | undefined
      try {
        confirmed = (await record.mutateAsync(input)).confirmedAfterLostReply
      } catch (error) {
        fail(error, input)
        return
      }
      toast.success(t(confirmed ? 'settlement.delivery.confirmed' : 'settlement.transfer.recorded'))
      onBooked()
    })
  }

  return {
    book,
    unresolved,
    isPending: record.isPending,
    phase: record.phase,
    cancelQueued: record.cancelQueued,
    warningDialog: warnings.dialog(book),
  }
}
