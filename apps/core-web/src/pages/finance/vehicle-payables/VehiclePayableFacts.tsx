import { useTranslation } from 'react-i18next'
import type { VehiclePayableDetail, VehiclePayableRow } from '@/api/vehicle-payables'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { parseLocalDate } from '@/lib/date-utils'
import { formatCurrency, formatDate } from '@/lib/format'

export function VehiclePayableStatusText({ payable }: { payable: VehiclePayableRow }) {
    const { t } = useTranslation('finance')
    const key = payable.is_overdue ? 'OVERDUE' : (payable.status as 'OPEN')
    return (
        <span className={payable.is_overdue || payable.status === 'REFUND_DUE' ? 'font-medium text-destructive' : 'text-muted-foreground'}>
            {t(`vehiclePayables.status.${key}`)}
            {payable.status === 'SETTLED_BY_SALE' && payable.sale_number ? ` ${payable.sale_number}` : ''}
        </span>
    )
}

export function VehiclePayableFacts({ payable }: { payable: VehiclePayableRow }) {
    const { t } = useTranslation('finance')
    const due = parseLocalDate(payable.due_date)
    const money = (value: string) => formatCurrency(Number(value))
    const facts = [
        [t('vehiclePayables.facts.amount'), money(payable.amount)],
        [t('vehiclePayables.facts.paid'), money(payable.paid_amount)],
        payable.status === 'REFUND_DUE'
            ? [t('vehiclePayables.facts.refund'), money(payable.refund_amount)]
            : [t('vehiclePayables.facts.open'), money(payable.open_amount)],
        [t('vehiclePayables.facts.due'), due ? formatDate(due) : ''],
    ]
    return (
        <div className="space-y-2">
            <p className="text-sm"><VehiclePayableStatusText payable={payable} /></p>
            <dl className="grid grid-cols-2 gap-2">
                {facts.map(([label, value]) => (
                    <div key={label}>
                        <dt className="text-xs text-muted-foreground">{label}</dt>
                        <dd className="font-medium tabular-nums">{value}</dd>
                    </div>
                ))}
            </dl>
        </div>
    )
}

/** A loan the seller declared as open, settled with the bank before the seller is paid (AUT-4509). */
export function VehiclePayableLoanNote({ loan }: { loan: VehiclePayableDetail['open_loan'] | undefined }) {
    const { t } = useTranslation('finance')
    if (!loan) return null
    return (
        <Alert role="note">
            <AlertDescription>
                {t('vehiclePayables.openLoan', {
                    bank: loan.bank ?? t('vehiclePayables.loanUnknown'),
                    amount: loan.amount === null ? t('vehiclePayables.loanUnknown') : formatCurrency(Number(loan.amount)),
                })}
            </AlertDescription>
        </Alert>
    )
}
