import { parseEuroInput } from '@/lib/euro-input'
import type { RecordPurchaseInvoicePaymentDto } from '@/api/types'

export type PaymentFormValues = {
    paidAt: string
    amount: string
    discount: string
    note: string
}

export type PaymentFormError =
    | 'dateRequired'
    | 'dateBeforeInvoice'
    | 'amountFormat'
    | 'amountInvalid'
    | 'amountForSkonto'
    | 'exceedsOpen'
    | 'skontoNotAllowed'
    | 'noteRequired'

/** Terms of the bill the dialog checks against; the server stays the authority (AUT-2573). */
export type PaymentTerms = {
    /** ISO day (yyyy-MM-dd) of the invoice date: payments before it are rejected. */
    invoiceDate: string
    total: number
    skontoPercent: number | null
    /** ISO day (yyyy-MM-dd): last day with Skonto. */
    skontoDeadline: string | null
    /** Holder of `purchase.invoice.skonto_override`: may deviate with a note. */
    canOverrideSkonto: boolean
}

const toCents = (value: number) => Math.round(value * 100)

/** Skonto beyond rate (total x percent, 0.01 slack) or after the deadline. */
export function skontoDeviates(values: PaymentFormValues, terms: PaymentTerms): boolean {
    const discount = values.discount.trim() === '' ? 0 : parseEuroInput(values.discount)
    if (discount === null || discount <= 0) return false
    if (terms.skontoPercent === null) return true
    const allowed = Math.round(terms.total * terms.skontoPercent) / 100
    const late = terms.skontoDeadline !== null && values.paidAt > terms.skontoDeadline
    return late || toCents(discount) > toCents(allowed) + 1
}

type ParsedAmounts = { amount: number; discount: number }

/** Amount and Skonto as euros, or the field error: empty or negative is "above 0", unreadable is a format error. */
function parseAmounts(values: PaymentFormValues): ParsedAmounts | 'amountFormat' | 'amountInvalid' {
    const amountText = values.amount.trim()
    const discountText = values.discount.trim()
    if (amountText === '' || amountText.startsWith('-') || discountText.startsWith('-')) return 'amountInvalid'
    const amount = parseEuroInput(amountText)
    const discount = discountText === '' ? 0 : parseEuroInput(discountText)
    if (amount === null || discount === null) return 'amountFormat'
    return toCents(amount) + toCents(discount) <= 0 ? 'amountInvalid' : { amount, discount }
}

/** First reason the dialog cannot be saved yet, or null. Drives the disabled button and its visible reason. */
export function paymentBlocker(
    values: PaymentFormValues,
    openAmount: number,
    terms?: PaymentTerms,
): PaymentFormError | null {
    if (!values.paidAt) return 'dateRequired'
    if (terms && values.paidAt < terms.invoiceDate) return 'dateBeforeInvoice'
    const parsed = parseAmounts(values)
    if (typeof parsed === 'string') return parsed
    const { amount, discount } = parsed
    if (amount === 0) return 'amountForSkonto'
    if (toCents(amount) + toCents(discount) > toCents(openAmount)) return 'exceedsOpen'
    if (terms && skontoDeviates(values, terms)) {
        if (!terms.canOverrideSkonto) return 'skontoNotAllowed'
        if (values.note.trim() === '') return 'noteRequired'
    }
    return null
}

/** Validates the payment dialog against the open amount and the bill terms and builds the API payload. */
export function buildPaymentPayload(
    values: PaymentFormValues,
    openAmount: number,
    terms?: PaymentTerms,
): { payload: RecordPurchaseInvoicePaymentDto } | { error: PaymentFormError } {
    const error = paymentBlocker(values, openAmount, terms)
    if (error) return { error }
    const amount = parseEuroInput(values.amount) ?? 0
    const discount = values.discount.trim() === '' ? 0 : (parseEuroInput(values.discount) ?? 0)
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
