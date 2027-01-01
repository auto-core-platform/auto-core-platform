import type { PurchaseInvoiceHoldInput, PurchaseInvoiceHoldReason } from '@/api/purchase-invoice-hold'
import type { PurchaseInvoice } from '@/api/types'
import { amountToText, readAmount } from '@/lib/amount-input'

export const HOLD_REASONS = [
  'GOODS_DAMAGED',
  'WRONG_QUANTITY',
  'WRONG_PRICE',
  'CREDIT_NOTE_EXPECTED',
  'OTHER',
] as const satisfies readonly PurchaseInvoiceHoldReason[]

export type HoldFormValues = {
  reason: PurchaseInvoiceHoldReason | ''
  note: string
  /** Empty: the whole bill. */
  amount: string
  until: string
}

export type HoldFormError = 'reasonRequired' | 'noteRequired' | 'amountInvalid' | 'amountTooHigh' | 'dateInvalid' | 'untilPast'

/** Values of the active mark, or an empty form for a new one. */
export function initialHoldValues(invoice: PurchaseInvoice): HoldFormValues {
  if (!invoice.hold) return { reason: '', note: '', amount: '', until: '' }
  const row = invoice.holds?.find((hold) => !hold.released_at)
  return {
    reason: invoice.hold.reason,
    note: invoice.hold.note ?? '',
    amount: amountToText(row?.amount),
    until: invoice.hold.until ?? '',
  }
}

const toCents = (value: number) => Math.round(value * 100)

/** First reason the form cannot be saved yet, or null. */
export function holdBlocker(values: HoldFormValues, openAmount: number, today: string): HoldFormError | null {
  if (!values.reason) return 'reasonRequired'
  if (values.reason === 'OTHER' && !values.note.trim()) return 'noteRequired'
  const amount = readAmount(values.amount)
  if (amount === undefined || (amount !== null && amount <= 0)) return 'amountInvalid'
  if (amount !== null && toCents(amount) > toCents(openAmount)) return 'amountTooHigh'
  return values.until && values.until < today ? 'untilPast' : null
}

/** What stays payable while the form is typed; null when nothing or an unreadable amount is typed. */
export function payableRest(values: HoldFormValues, openAmount: number): number | null {
  const amount = readAmount(values.amount)
  if (amount == null || amount <= 0 || toCents(amount) >= toCents(openAmount)) return null
  return (toCents(openAmount) - toCents(amount)) / 100
}

/** Only for values without a blocker. */
export function holdInput(values: HoldFormValues): PurchaseInvoiceHoldInput {
  return {
    reason: values.reason as PurchaseInvoiceHoldReason,
    note: values.note.trim() || null,
    amount: readAmount(values.amount) ?? null,
    until: values.until || null,
  }
}
