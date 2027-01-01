import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { format } from 'date-fns'
import { toast } from 'sonner'

import { usePayVehicleBank, type VehiclePayableDetail } from '@/api/vehicle-payables'
import { Button } from '@/components/ui/button'
import { useBookingLock } from '@/api/usePostingLock'
import { guardDateSubmit } from '@/components/ui/date-field'
import { BookingDateField } from '@/features/posting-date/BookingDateField'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { parseLocalDate } from '@/lib/date-utils'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatDate } from '@/lib/format'

type Loan = NonNullable<VehiclePayableDetail['open_loan']>

function day(value: string | null): string {
    const date = value ? parseLocalDate(value) : null
    return date ? formatDate(date) : ''
}

/** The split of a financed car: what goes to the bank, what stays for the seller, what the seller owes. */
export function VehiclePayableLoan({ loan }: { loan: VehiclePayableDetail['open_loan'] | undefined }) {
    const { t } = useTranslation('finance')
    if (!loan) return null
    const money = (value: string) => formatCurrency(Number(value))
    const lines: [string, string][] = loan.amount === null
        ? []
        : [
              [t('vehiclePayables.loan.bankAmount'), money(loan.amount)],
              [t('vehiclePayables.loan.customer'), money(loan.customer_share)],
              ...(Number(loan.customer_owes) > 0 ? [[t('vehiclePayables.loan.owes'), money(loan.customer_owes)] as [string, string]] : []),
          ]
    return (
        <section aria-label={t('vehiclePayables.loan.title')} className="space-y-2 rounded-lg border p-3 text-sm">
            <h3 className="font-medium">{t('vehiclePayables.loan.title')}</h3>
            {!loan.recorded && <p className="text-muted-foreground">{t('vehiclePayables.loan.declared')}</p>}
            <p className="break-words text-muted-foreground">
                {[loan.bank && t('vehiclePayables.loan.bank', { bank: loan.bank }), loan.contract_number && t('vehiclePayables.loan.contract', { number: loan.contract_number })]
                    .filter(Boolean)
                    .join(' · ')}
            </p>
            {loan.amount === null && <p>{t('vehiclePayables.loan.amountUnknown')}</p>}
            <dl className="space-y-1">
                {lines.map(([label, value]) => (
                    <div key={label} className="flex justify-between gap-3">
                        <dt className="text-muted-foreground">{label}</dt>
                        <dd className="font-medium tabular-nums">{value}</dd>
                    </div>
                ))}
            </dl>
            {loan.bank_paid_on && <p>{t('vehiclePayables.loan.paidOn', { date: day(loan.bank_paid_on) })}</p>}
        </section>
    )
}

/** Only an entry: the user pays at their own bank and records the day here. */
export function VehicleBankPaymentForm({ payableId, loan, onDone }: { payableId: string; loan: Loan; onDone: () => void }) {
    const { t } = useTranslation('finance')
    const pay = usePayVehicleBank(payableId)
    const lock = useBookingLock({ vehiclePurchaseId: payableId })
    const today = format(new Date(), 'yyyy-MM-dd')
    const [paidAt, setPaidAt] = useState(today)
    const reason = paidAt ? null : t('vehiclePayables.form.reason.date')

    const submit = guardDateSubmit(() => {
        if (reason) return
        pay.mutate(paidAt, {
            onSuccess: () => {
                toast.success(t('vehiclePayables.loan.saved'))
                onDone()
            },
        })
    })

    return (
        <form onSubmit={submit} className="space-y-3 rounded-lg border p-3" aria-label={t('vehiclePayables.actions.payBank')}>
            <div className="flex items-center gap-1.5">
                <p className="font-medium tabular-nums">{formatCurrency(Number(loan.amount))} · {loan.bank}</p>
                <InfoHint label={t('vehiclePayables.loan.infoLabel')}>{t('vehiclePayables.loan.info')}</InfoHint>
            </div>
            <div className="space-y-1">
                <Label htmlFor="vehicle-bank-date" className={REQUIRED_LABEL_CLASS}>{t('vehiclePayables.loan.date')}</Label>
                <BookingDateField lock={lock} id="vehicle-bank-date" required maxDate={today} value={paidAt} onChange={setPaidAt} />
            </div>
            {pay.isError && <p role="alert" className="text-sm text-destructive">{getErrorMessage(pay.error)}</p>}
            <Button type="submit" className="min-h-11 w-full" disabled={Boolean(reason) || pay.isPending} aria-describedby={disabledReasonDescribedBy('vehicle-bank-reason', reason)}>
                {t('vehiclePayables.loan.save')}
            </Button>
            <DisabledReason id="vehicle-bank-reason" reason={reason} />
        </form>
    )
}
