import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useRecordSettlement } from '@/api/useInvoiceSettlement'
import { todayInputValue } from '@/lib/date-utils'
import { useSettlementToasts } from './useSettlementToasts'
import { holdsForInvalidDate } from '@/components/ui/date-guard'

/** Method and external receipt fields of the record-settlement form, and its submit. */
export function useRecordSettlementForm(invoiceId: string, needsExternalReceipt: boolean) {
  const { t } = useTranslation('finance')
  const record = useRecordSettlement(invoiceId)
  const toasts = useSettlementToasts()
  const [method, setMethod] = useState<'CASH' | 'CARD'>('CASH')
  const [externalNumber, setExternalNumber] = useState('')
  const [externalDate, setExternalDate] = useState(() => todayInputValue())

  const submit = (paymentMethod = method) => {
    if (holdsForInvalidDate()) return
    if (needsExternalReceipt && (!externalNumber.trim() || !externalDate)) {
      toast.error(t('settlement.toast.externalFieldsRequired'))
      return
    }
    record.mutate(
      {
        method: paymentMethod,
        externalReceiptNumber: needsExternalReceipt ? externalNumber.trim() : undefined,
        externalReceiptDate: needsExternalReceipt ? externalDate : undefined,
      },
      { onSuccess: toasts.onRecordSuccess, onError: toasts.onError },
    )
  }

  return {
    method,
    setMethod,
    externalNumber,
    setExternalNumber,
    externalDate,
    setExternalDate,
    submit,
    isPending: record.isPending,
    canSubmit: !needsExternalReceipt || Boolean(externalNumber.trim() && externalDate),
  }
}
