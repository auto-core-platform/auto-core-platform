import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useRecordSettlement } from '@/api/useInvoiceSettlement'
import { todayInputValue } from '@/lib/date-utils'
import { settlementAmount } from './settlement-amount'
import { useSettlementToasts } from './useSettlementToasts'
import { externalReceiptIssues, readPaymentWarnings, type PaymentWarning } from './payment-checks'
import { holdsForInvalidDate } from '@/components/ui/date-guard'

type RecordInput = Parameters<ReturnType<typeof useRecordSettlement>['mutate']>[0]

/** Amount, method and external receipt fields of the record-settlement form, and its submit. */
export function useRecordSettlementForm(invoiceId: string, needsExternalReceipt: boolean, outstanding?: string) {
  const { i18n } = useTranslation('finance')
  const record = useRecordSettlement(invoiceId)
  const toasts = useSettlementToasts()
  const [method, setMethod] = useState<'CASH' | 'CARD'>('CASH')
  const [externalNumber, setExternalNumber] = useState('')
  const [externalDate, setExternalDate] = useState(() => todayInputValue())
  const [attempted, setAttempted] = useState(false)
  const [asked, setAsked] = useState<{ warnings: PaymentWarning[]; input: RecordInput } | null>(null)
  const fieldIds = { number: useId(), date: useId() }
  const issues = externalReceiptIssues(externalNumber, externalDate, todayInputValue())

  const [typedAmount, setAmount] = useState<string | null>(null)
  const amount = settlementAmount(typedAmount, outstanding, i18n.language)

  const send = (input: RecordInput) => {
    record.mutate(input, {
      onSuccess: (result) => {
        // The next part payment starts with the new rest and needs its own receipt number.
        // A rejected or open signing keeps the typed values for the retry.
        if (result.payment?.status.startsWith('SETTLED')) {
          setAmount(null)
          setExternalNumber('')
          setAttempted(false)
        }
        toasts.onRecordSuccess(result)
      },
      onError: (error) => {
        const warnings = readPaymentWarnings(error)
        if (warnings) setAsked({ warnings, input })
        else toasts.onError(error)
      },
    })
  }

  const submit = (paymentMethod = method) => {
    if (amount.blocker) return
    if (holdsForInvalidDate()) return
    if (needsExternalReceipt && (issues.number || issues.date)) {
      setAttempted(true)
      document.getElementById(issues.number ? fieldIds.number : fieldIds.date)?.focus()
      return
    }
    send({
      method: paymentMethod,
      amount: amount.apiAmount,
      externalReceiptNumber: needsExternalReceipt ? externalNumber.trim() : undefined,
      externalReceiptDate: needsExternalReceipt ? externalDate : undefined,
    })
  }

  const confirmWarnings = () => {
    if (!asked) return
    setAsked(null)
    send({ ...asked.input, confirmWarnings: true })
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
    canSubmit: !amount.blocker && (!needsExternalReceipt || (!issues.number && !issues.date)),
    fieldIds,
    // A future date is named at once; a missing value only after a try to record.
    numberIssue: attempted ? issues.number : null,
    dateIssue: attempted || issues.date === 'SETTLEMENT_RECEIPT_DATE_IN_FUTURE' ? issues.date : null,
    warnings: asked?.warnings ?? null,
    dismissWarnings: () => setAsked(null),
    confirmWarnings,
  }
}
