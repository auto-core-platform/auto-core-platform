import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLoanerProtocol } from '@/api/loaner-protocol'

/** With approved terms "sign now" follows the hand-over; otherwise the dialog closes. */
export function useSignAfterHandOver(bookingId: string, onClose: () => void) {
  const { data } = useLoanerProtocol(bookingId)
  const [signing, setSigning] = useState(false)
  const finish = data?.terms ? () => setSigning(true) : onClose
  return { signing, finish }
}

export function LoanerNoDeductibleWarning({ bookingId }: { bookingId: string }) {
  const { t } = useTranslation('workshop')
  const { data } = useLoanerProtocol(bookingId)
  if (!data || data.terms?.deductibleCents) return null
  return (
    <p role='status' className='text-sm font-medium text-destructive'>
      {t('loanerProtocol.noDeductible')}
    </p>
  )
}
