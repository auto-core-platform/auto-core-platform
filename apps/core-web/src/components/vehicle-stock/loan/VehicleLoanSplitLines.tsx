import { useTranslation } from 'react-i18next'

import { formatCurrency } from '@/lib/format'

type Props = {
    /** Null while the bank has not named it. */
    bank: string | null
    /** Both null for users who may not see the purchase price. */
    customerShare: string | null
    customerOwes: string | null
}

/** Who gets what: the bank, the seller's part, and what the seller owes when the loan is higher. */
export function VehicleLoanSplitLines({ bank, customerShare, customerOwes }: Props) {
    const { t } = useTranslation('vehicleStock')
    const money = (value: string) => formatCurrency(Number(value))
    if (bank === null) return <p className="text-sm text-muted-foreground">{t('loan.amountUnknown')}</p>
    const lines = [
        [t('loan.split.bank'), money(bank)],
        ...(customerShare !== null ? [[t('loan.split.customer'), money(customerShare)]] : []),
        ...(customerOwes !== null && Number(customerOwes) > 0 ? [[t('loan.split.owes'), money(customerOwes)]] : []),
    ]
    return (
        <dl className="space-y-1 text-sm" aria-label={t('loan.split.title')}>
            {lines.map(([label, value]) => (
                <div key={label} className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="font-medium tabular-nums">{value}</dd>
                </div>
            ))}
        </dl>
    )
}
