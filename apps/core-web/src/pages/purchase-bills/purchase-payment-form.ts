import { parseDecimalInput } from '@/lib/decimal-input'
import type { RecordPurchaseInvoicePaymentDto } from '@/api/types'

export type PaymentFormValues = {
    paidAt: string
    amount: string
    discount: string
    note: string
}

export type PaymentFormError = 'dateRequired' | 'amountInvalid' | 'exceedsOpen'

const toCents = (value: number) => Math.round(value * 100)

/** Validates the payment dialog against the open amount and builds the API payload. */
export function buildPaymentPayload(
    values: PaymentFormValues,
    openAmount: number,
): { payload: RecordPurchaseInvoicePaymentDto } | { error: PaymentFormError } {
    if (!values.paidAt) return { error: 'dateRequired' }
    const amount = parseDecimalInput(values.amount)
    const discount = values.discount.trim() === '' ? 0 : parseDecimalInput(values.discount)
    if (amount === null || discount === null || amount < 0 || discount < 0 || toCents(amount) + toCents(discount) <= 0) {
        return { error: 'amountInvalid' }
    }
    if (toCents(amount) + toCents(discount) > toCents(openAmount)) return { error: 'exceedsOpen' }
    const note = values.note.trim()
    return {
        payload: {
            paidAt: values.paidAt,
            amount: toCents(amount) / 100,
            ...(discount > 0 ? { discountAmount: toCents(discount) / 100 } : {}),
            ...(note ? { note } : {}),
        },
    }
}

/** Opening values: today and the full open amount (German decimal comma). */
export function initialPaymentValues(today: string, openAmount: number): PaymentFormValues {
    return { paidAt: today, amount: openAmount.toFixed(2).replace('.', ','), discount: '', note: '' }
}
