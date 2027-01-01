import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import type { PurchaseInvoiceHold } from '@/api/purchase-invoice-hold'
import { formatCurrency } from '@/lib/format'
import {
    paymentBlocker,
    paymentTouchesHold,
    skontoDeviates,
    type PaymentFormError,
    type PaymentFormValues,
    type PaymentTerms,
} from './purchase-payment-form'

export type HoldConfirmation = { hold: PurchaseInvoiceHold | null | undefined; confirmed: boolean }

export type PaymentGate = {
    /** Bill terms including the override right of the current user. */
    terms: PaymentTerms | undefined
    blocker: PaymentFormError | null
    /** Short translated reason shown under the disabled save button. */
    reason: string | null
    /** A deviating Skonto (holders of the override right) and a payment on a held bill need a note. */
    noteRequired: boolean
    /** The payment reaches into the part marked "do not pay" and has to be confirmed (AUT-4911). */
    touchesHold: boolean
}

/** What keeps "Zahlung speichern" disabled and whether the note is a required field (AUT-2573). */
export function usePaymentGate(
    values: PaymentFormValues,
    openAmount: number,
    billTerms: Omit<PaymentTerms, 'canOverrideSkonto'> | undefined,
    { hold, confirmed }: HoldConfirmation,
): PaymentGate {
    const { t } = useTranslation('finance')
    const access = useAccess()
    const terms = billTerms && { ...billTerms, canOverrideSkonto: can(access, 'purchase.invoice.skonto_override') }
    const touchesHold = paymentTouchesHold(values, hold)
    const holdBlocker = !confirmed ? 'holdUnconfirmed' : values.note.trim() ? null : 'holdNoteRequired'
    const blocker = paymentBlocker(values, openAmount, terms) ?? (touchesHold ? holdBlocker : null)
    return {
        terms,
        blocker,
        reason: blocker ? t(`purchaseBills.payment.errors.${blocker}`, { open: formatCurrency(openAmount) }) : null,
        noteRequired: touchesHold || (!!terms?.canOverrideSkonto && skontoDeviates(values, terms)),
        touchesHold,
    }
}
