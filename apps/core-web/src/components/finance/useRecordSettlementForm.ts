import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useRecordSettlement, type SettlementResponse } from '@/api/useInvoiceSettlement'
import { todayInputValue } from '@/lib/date-utils'
import { settlementAmount } from './settlement-amount'
import { useSettlementToasts } from './useSettlementToasts'
import { holdsForInvalidDate } from '@/components/ui/date-guard'

/** Amount, method and external receipt fields of the record-settlement form, and its submit. */
export function useRecordSettlementForm(invoiceId: string, needsExternalReceipt: boolean, outstanding?: string) {
  const { t, i18n } = useTranslation('finance')
  const toasts = useSettlementToasts()
  const [method, setMethod] = useState<'CASH' | 'CARD'>('CASH')
  const [externalNumber, setExternalNumber] = useState('')
  const [externalDate, setExternalDate] = useState(() => todayInputValue())

  const [typedAmount, setAmount] = useState<string | null>(null)
  const amount = settlementAmount(typedAmount, outstanding, i18n.language)

  const onRecorded = (result: SettlementResponse) => {
    // The next part payment starts with the new rest and needs its own receipt number.
    // A rejected or open signing keeps the typed values for the retry.
    if (result.payment?.status.startsWith('SETTLED')) {
      setAmount(null)
      setExternalNumber('')
    }
    toasts.onRecordSuccess(result)
  }
  const record = useRecordSettlement(invoiceId, onRecorded)

  const submit = (paymentMethod = method) => {
    // Enter in a field must not queue a second payment while one is on its way.
    if (amount.blocker || record.isPending) return
    if (holdsForInvalidDate()) return
    if (needsExternalReceipt && (!externalNumber.trim() || !externalDate)) {
      toast.error(t('settlement.toast.externalFieldsRequired'))
      return
    }
    record.mutate(
      {
        method: paymentMethod,
        amount: amount.apiAmount,
        externalReceiptNumber: needsExternalReceipt ? externalNumber.trim() : undefined,
        externalReceiptDate: needsExternalReceipt ? externalDate : undefined,
      },
      {
        onSuccess: onRecorded,
        onError: toasts.onError,
      },
    )
  }

  return {
    amount: amount.value,
    setAmount,
    amountBlocker: amount.blocker,
    method,
    setMethod,
    externalNumber,
    setExternalNumber,
    externalDate,
    setExternalDate,
    submit,
    isPending: record.isPending,
    phase: record.phase,
    cancelQueued: record.cancelQueued,
    canSubmit:
      !amount.blocker && (!needsExternalReceipt || Boolean(externalNumber.trim() && externalDate)),
  }
}
