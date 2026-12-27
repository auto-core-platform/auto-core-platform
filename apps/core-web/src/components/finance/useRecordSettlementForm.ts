import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useRecordSettlement } from '@/api/useInvoiceSettlement'
import { settlementAmount } from './settlement-amount'
import { useSettlementToasts } from './useSettlementToasts'
import { useExternalReceiptFields } from './useExternalReceiptFields'
import { usePaymentWarnings } from './usePaymentWarnings'
import { holdsForInvalidDate } from '@/components/ui/date-guard'

type RecordInput = Parameters<ReturnType<typeof useRecordSettlement>['mutate']>[0]

/** Amount, method and external receipt fields of the record-settlement form, and its submit. */
export function useRecordSettlementForm(invoiceId: string, needsExternalReceipt: boolean, outstanding?: string) {
  const { i18n } = useTranslation('finance')
  const record = useRecordSettlement(invoiceId)
  const toasts = useSettlementToasts()
  const [method, setMethod] = useState<'CASH' | 'CARD'>('CASH')
  const receipt = useExternalReceiptFields(needsExternalReceipt)

  const [typedAmount, setAmount] = useState<string | null>(null)
  const amount = settlementAmount(typedAmount, outstanding, i18n.language)

  const warnings = usePaymentWarnings<RecordInput>()

  const send = (input: RecordInput) => {
    record.mutate(input, {
      onSuccess: (result) => {
        // The next part payment starts with the new rest.
        // A rejected or open signing keeps the typed values for the retry.
        if (result.payment?.status.startsWith('SETTLED')) {
          setAmount(null)
          receipt.reset()
        }
        toasts.onRecordSuccess(result)
      },
      onError: (error) => {
        if (!warnings.ask(error, input)) toasts.onError(error)
      },
    })
  }
  const submit = (paymentMethod = method) => {
    if (amount.blocker) return
    if (holdsForInvalidDate()) return
    if (!receipt.check()) return
    send({
      method: paymentMethod,
      amount: amount.apiAmount,
      externalReceiptNumber: needsExternalReceipt ? receipt.number.trim() : undefined,
      externalReceiptDate: needsExternalReceipt ? receipt.date : undefined,
    })
  }

  return {
    amount: amount.value,
    setAmount,
    amountBlocker: amount.blocker,
    method,
    setMethod,
    receipt,
    submit,
    isPending: record.isPending,
    canSubmit: !amount.blocker && receipt.complete,
    warningDialog: warnings.dialog(send),
  }
}
