import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { postSettlement, type RecordSettlementInput } from '@/api/useInvoiceSettlement'
import { useExternalReceiptFields } from '@/components/finance/useExternalReceiptFields'
import { settlementAmount } from '@/components/finance/settlement-amount'
import { holdsForInvalidDate } from '@/components/ui/date-guard'
import { generateId } from '@/lib/id'

/**
 * Cash and card recorded on the invoice (external register or signed receipt), part amounts as on the invoice
 * page. The same values keep their key, so a repeat after a lost answer books nothing twice.
 */
export function useManualCheckout(external: boolean, amountToPay: string) {
  const { i18n } = useTranslation('finance')
  const [method, setMethod] = useState<'CASH' | 'CARD'>('CASH')
  const [typed, setAmount] = useState<string | null>(null)
  const receipt = useExternalReceiptFields(external)
  const amount = settlementAmount(typed, amountToPay, i18n.language)
  const last = useRef<{ request: string; key: string } | null>(null)

  const input = (): RecordSettlementInput => ({
    method,
    amount: amount.apiAmount,
    externalReceiptNumber: external ? receipt.number.trim() : undefined,
    externalReceiptDate: external ? receipt.date : undefined,
  })

  return {
    method,
    setMethod,
    amount,
    setAmount,
    receipt,
    input,
    /** False while a field still has to be corrected; the field says why. */
    check: () => !holdsForInvalidDate() && receipt.check(),
    pay: async (invoiceId: string, values: RecordSettlementInput) => {
      const request = JSON.stringify([invoiceId, values.method, values.amount, values.externalReceiptNumber, values.externalReceiptDate])
      const key = last.current?.request === request ? last.current.key : generateId()
      last.current = { request, key }
      const result = await postSettlement(invoiceId, { ...values, idempotencyKey: key })
      // The next part payment is a new request with its own receipt number.
      last.current = null
      setAmount(null)
      receipt.reset()
      return result
    },
  }
}
