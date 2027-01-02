import { parseEuroInput } from '@/lib/euro-input'
import type { RecordPurchaseInvoicePaymentDto } from '@/api/types'
import type { PurchaseInvoiceHold } from '@/api/purchase-invoice-hold'
import { skontoAmount, skontoState, type SkontoTerms } from './purchase-payment-skonto'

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
    | 'holdNoteRequired'
    | 'holdUnconfirmed'

/** Terms of the bill the dialog checks against; the server stays the authority (AUT-2573). */
export type PaymentTerms = SkontoTerms & {
    /** ISO day (yyyy-MM-dd) of the invoice date: payments before it are rejected. */
    invoiceDate: string
    /** Holder of `purchase.invoice.skonto_override`: may deviate with a note. */
    canOverrideSkonto: boolean
}

const toCents = (value: number) => Math.round(value * 100)

/** Skonto beyond rate (total x percent, 0.01 slack) or after the deadline. */
export function skontoDeviates(values: PaymentFormValues, terms: PaymentTerms): boolean {
    const discount = values.discount.trim() === '' ? 0 : parseEuroInput(values.discount)
    if (discount === null || discount <= 0) return false
    if (terms.skontoPercent === null) return true
    const allowed = skontoAmount(terms.total, terms.skontoPercent)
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

/** True when money and Skonto reach into the part marked "do not pay" (AUT-4911); paying the rest does not. */
export function paymentTouchesHold(values: PaymentFormValues, hold: PurchaseInvoiceHold | null | undefined): boolean {
    const parsed = parseAmounts(values)
    if (!hold || typeof parsed === 'string') return false
    return toCents(parsed.amount) + toCents(parsed.discount) > toCents(Number(hold.payable_amount))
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

const formatInput = (value: number) => value.toFixed(2).replace('.', ',')

/** Amount and Skonto for a payment date: Skonto only inside the deadline, else the full open amount. */
function fullPaymentFields(paidAt: string, openAmount: number, terms?: SkontoTerms) {
    const offer = terms ? skontoState(paidAt, openAmount, terms) : null
    return offer?.kind === 'offer'
        ? { amount: formatInput(offer.pay), discount: formatInput(offer.discount) }
        : { amount: formatInput(openAmount), discount: '' }
}

/**
 * Opening values: today and the full open amount (German decimal comma), minus Skonto inside the deadline. Of a partly
 * held bill only the payable rest is proposed.
 */
export function initialPaymentValues(
    today: string,
    openAmount: number,
    terms?: SkontoTerms,
    hold?: PurchaseInvoiceHold | null,
): PaymentFormValues {
    const payable = Number(hold?.payable_amount ?? 0)
    if (payable > 0) return { paidAt: today, amount: formatInput(payable), discount: '', note: '' }
    return { paidAt: today, ...fullPaymentFields(today, openAmount, terms), note: '' }
}

/** Pays the full rest with or without the offered Skonto (one click in the dialog). */
export function withSkonto(values: PaymentFormValues, openAmount: number, terms: SkontoTerms, on: boolean) {
    const fields = on ? fullPaymentFields(values.paidAt, openAmount, terms) : { amount: formatInput(openAmount), discount: '' }
    return { ...values, ...fields }
}

/**
 * Applies one edit. A new date re-fits a full payment to the Skonto deadline; a partial amount drops the Skonto the
 * dialog pre-filled (product decision: Skonto only for a full payment inside the deadline).
 */
export function changePaymentValue(
    values: PaymentFormValues,
    key: keyof PaymentFormValues,
    value: string,
    openAmount: number,
    terms?: SkontoTerms,
): PaymentFormValues {
    const next = { ...values, [key]: value }
    if (!terms) return next
    if (key === 'paidAt') {
        const amount = parseEuroInput(values.amount)
        const discount = values.discount.trim() === '' ? 0 : parseEuroInput(values.discount)
        const full = amount !== null && discount !== null && toCents(amount) + toCents(discount) === toCents(openAmount)
        return full ? { ...next, ...fullPaymentFields(value, openAmount, terms) } : next
    }
    if (key === 'amount') {
        const offer = skontoState(values.paidAt, openAmount, terms)
        const preset = offer?.kind === 'offer' && values.discount === formatInput(offer.discount)
        const typed = parseEuroInput(value)
        if (preset && (typed === null || toCents(typed) !== toCents(offer.pay))) return { ...next, discount: '' }
    }
    return next
}
