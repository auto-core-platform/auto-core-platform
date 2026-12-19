import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { formatCurrency } from '@/lib/format'
import {
    paymentBlocker,
    skontoDeviates,
    type PaymentFormError,
    type PaymentFormValues,
    type PaymentTerms,
} from './purchase-payment-form'

export type PaymentGate = {
    /** Bill terms including the override right of the current user. */
    terms: PaymentTerms | undefined
    blocker: PaymentFormError | null
    /** Short translated reason shown under the disabled save button. */
    reason: string | null
    /** A deviating Skonto needs a note: only for holders of the override right. */
    noteRequired: boolean
}

/** What keeps "Zahlung speichern" disabled and whether the note is a required field (AUT-2573). */
export function usePaymentGate(
    values: PaymentFormValues,
    openAmount: number,
    billTerms: Omit<PaymentTerms, 'canOverrideSkonto'> | undefined,
): PaymentGate {
    const { t } = useTranslation('finance')
    const access = useAccess()
    const terms = billTerms && { ...billTerms, canOverrideSkonto: can(access, 'purchase.invoice.skonto_override') }
    const blocker = paymentBlocker(values, openAmount, terms)
    return {
        terms,
        blocker,
        reason: blocker ? t(`purchaseBills.payment.errors.${blocker}`, { open: formatCurrency(openAmount) }) : null,
        noteRequired: !!terms?.canOverrideSkonto && skontoDeviates(values, terms),
    }
}
