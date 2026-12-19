import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { formatCurrency, formatIsoDateOnlyLocalized, formatTaxRatePercent } from '@/lib/format'
import { parseDecimalInput } from '@/lib/decimal-input'
import type { PaymentFormValues } from './purchase-payment-form'
import { skontoState, type SkontoTerms } from './purchase-payment-skonto'

type Props = {
    values: PaymentFormValues
    openAmount: number
    terms: SkontoTerms
    /** Pay the full rest with (true) or without (false) the offered Skonto. */
    onToggle: (on: boolean) => void
}

/** Skonto rate and deadline of the bill, the pre-filled deduction and the one-click switch (AUT-2765). */
export function PurchaseBillPaymentSkonto({ values, openAmount, terms, onToggle }: Props) {
    const { t, i18n } = useTranslation('finance')
    const state = skontoState(values.paidAt, openAmount, terms)
    if (!state) return null
    const percent = formatTaxRatePercent(state.percent, i18n.language)
    const deadline = formatIsoDateOnlyLocalized(state.deadline, i18n.language)
    if (state.kind !== 'offer') {
        return (
            <p className="text-sm text-muted-foreground" data-testid="payment-skonto-info">
                {state.kind === 'used'
                    ? t('purchaseBills.payment.skonto.used')
                    : t('purchaseBills.payment.skonto.expired', { deadline })}
            </p>
        )
    }
    const amount = parseDecimalInput(values.amount)
    const applied = values.discount.trim() !== ''
    const full = !applied && amount !== null && Math.round(amount * 100) === Math.round(openAmount * 100)
    return (
        <div className="space-y-2 rounded-md border bg-muted/40 p-3 text-sm" data-testid="payment-skonto-info">
            <p>
                {t('purchaseBills.payment.skonto.offer', {
                    percent,
                    deadline,
                    discount: formatCurrency(state.discount),
                })}
            </p>
            {!applied && !full && <p className="text-muted-foreground">{t('purchaseBills.payment.skonto.partial')}</p>}
            {(applied || full) && (
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="max-sm:min-h-11"
                    data-action-exempt="ui-state"
                    onClick={() => onToggle(!applied)}
                >
                    {applied ? t('purchaseBills.payment.skonto.without') : t('purchaseBills.payment.skonto.with')}
                </Button>
            )}
        </div>
    )
}
