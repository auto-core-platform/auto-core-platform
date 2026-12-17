import { useTranslation } from 'react-i18next'
import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import type { PaymentFormValues } from './purchase-payment-form'

type Props = {
    values: PaymentFormValues
    onChange: (key: keyof PaymentFormValues) => (value: string) => void
    /** ISO day: earlier payment dates are rejected. */
    invoiceDate?: string
    /** A deviating Skonto needs a note (holder of the override right). */
    noteRequired: boolean
}

/** Date, amount, Skonto and note inputs of the payment dialog. */
export function PurchaseBillPaymentFields({ values, onChange: set, invoiceDate, noteRequired }: Props) {
    const { t } = useTranslation('finance')
    return (
        <>
                    <div className="space-y-2">
                        <Label htmlFor="payment-date" className={REQUIRED_LABEL_CLASS}>{t('purchaseBills.payment.date')}</Label>
                        <DateField
                            value={values.paidAt}
                            onChange={set('paidAt')}
                            minDate={invoiceDate}
                            id="payment-date"
                            required
                            aria-label={t('purchaseBills.payment.date')}
                        />
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="payment-amount" className={REQUIRED_LABEL_CLASS}>{t('purchaseBills.payment.amount')}</Label>
                        <Input
                            id="payment-amount"
                            aria-required
                            inputMode="decimal"
                            className="max-sm:min-h-11"
                            value={values.amount}
                            onChange={(e) => set('amount')(e.target.value)}
                        />
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="payment-discount">{t('purchaseBills.payment.discount')}</Label>
                        <Input
                            id="payment-discount"
                            inputMode="decimal"
                            className="max-sm:min-h-11"
                            value={values.discount}
                            onChange={(e) => set('discount')(e.target.value)}
                        />
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="payment-note" className={noteRequired ? REQUIRED_LABEL_CLASS : undefined}>
                            {t('purchaseBills.payment.note')}
                        </Label>
                        <Input
                            id="payment-note"
                            aria-required={noteRequired}
                            maxLength={500}
                            className="max-sm:min-h-11"
                            value={values.note}
                            onChange={(e) => set('note')(e.target.value)}
                        />
                    </div>
        </>
    )
}
