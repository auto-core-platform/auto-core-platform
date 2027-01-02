import { useTranslation } from 'react-i18next'
import type { Invoice } from '@/api/types'

export type CreditBalanceHintKind = 'paid' | 'exceedsRest' | 'writtenOff'

type BalanceFields = Pick<Invoice, 'paid_amount' | 'outstanding_amount' | 'customer_credit_amount' | 'payment_state'>

const num = (value: string | undefined): number => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * Which hint the credit note dialog shows (AUT-2660): the invoice is already paid or overpaid, or the credit
 * exceeds the open rest of a part-paid invoice. Both mean the credit adds customer credit (Guthaben).
 */
export function creditBalanceHintKind(invoice: BalanceFields, previewGross: number): CreditBalanceHintKind | null {
  // AUT-4237: the API refuses to credit what is written off.
  if (invoice.payment_state === 'WRITTEN_OFF') return 'writtenOff'
  const paid = num(invoice.paid_amount)
  if (paid <= 0) return null
  if (num(invoice.outstanding_amount) <= 0 || num(invoice.customer_credit_amount) > 0) return 'paid'
  return previewGross > num(invoice.outstanding_amount) ? 'exceedsRest' : null
}

/** One short line under the credit preview; nothing for an unpaid invoice. */
export function CreditBalanceHint({ invoice, previewGross }: { invoice: BalanceFields; previewGross: number }) {
  const { t } = useTranslation('finance')
  const kind = creditBalanceHintKind(invoice, previewGross)
  if (!kind) return null
  return (
    <p role='note' className='text-xs text-muted-foreground' data-testid='credit-note-balance-hint'>
      {t(`creditNotes.createDialog.balanceHint.${kind}`)}
    </p>
  )
}
