import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useCancelVehiclePayment, type VehiclePayableDetail, type VehiclePayablePayment } from '@/api/vehicle-payables'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { getErrorMessage } from '@/lib/error-utils'
import { parseLocalDate } from '@/lib/date-utils'
import { formatCurrency, formatDate } from '@/lib/format'

const REASON_ID = 'vehicle-payment-cancel-reason'

function CancelForm({ payableId, paymentId, onDone }: { payableId: string; paymentId: string; onDone: () => void }) {
    const { t } = useTranslation('finance')
    const cancel = useCancelVehiclePayment(payableId)
    const [reason, setReason] = useState('')
    const missing = reason.trim() ? null : t('vehiclePayables.form.reason.cancelReason')
    return (
        <form
            className="mt-2 w-full space-y-2"
            onSubmit={(event) => {
                event.preventDefault()
                if (missing) return
                cancel.mutate(
                    { paymentId, reason: reason.trim() },
                    {
                        onSuccess: () => {
                            toast.success(t('vehiclePayables.cancelled'))
                            onDone()
                        },
                    },
                )
            }}
        >
            <Label htmlFor="vehicle-payment-cancel" className={REQUIRED_LABEL_CLASS}>{t('vehiclePayables.form.cancelReason')}</Label>
            <Input id="vehicle-payment-cancel" className="min-h-11" maxLength={500} aria-required="true" value={reason} onChange={(event) => setReason(event.target.value)} />
            {cancel.isError && <p role="alert" className="text-sm text-destructive">{getErrorMessage(cancel.error)}</p>}
            <Button type="submit" variant="destructive" className="min-h-11" disabled={Boolean(missing) || cancel.isPending} aria-describedby={disabledReasonDescribedBy(REASON_ID, missing)}>
                {t('vehiclePayables.form.confirmCancel')}
            </Button>
            <DisabledReason id={REASON_ID} reason={missing} />
        </form>
    )
}

function PaymentLine({ payment }: { payment: VehiclePayablePayment }) {
    const { t } = useTranslation('finance')
    const date = parseLocalDate(payment.paid_at)
    const detail = [payment.to_bank ? t('vehiclePayables.bankPayment') : null, payment.receipt_number, payment.invoice_number, payment.note].filter(Boolean).join(' · ')
    return (
        <div className={payment.cancelled ? 'text-muted-foreground line-through' : undefined}>
            <p className="font-medium tabular-nums">
                {date ? formatDate(date) : ''} · {formatCurrency(Number(payment.amount))} · {t(`vehiclePayables.method.${payment.method as 'CASH'}`)}
            </p>
            {detail && <p className="break-words text-sm text-muted-foreground">{detail}</p>}
        </div>
    )
}

type Props = {
    payable: VehiclePayableDetail
    canCancel: boolean
    cancelTarget: string | null
    onCancelTarget: (paymentId: string | null) => void
}

export function VehiclePayablePayments({ payable, canCancel, cancelTarget, onCancelTarget }: Props) {
    const { t } = useTranslation('finance')
    if (payable.payments.length === 0) return <p className="text-sm text-muted-foreground">{t('vehiclePayables.noPayments')}</p>
    return (
        <ul className="divide-y" aria-label={t('vehiclePayables.payments')}>
            {payable.payments.map((payment) => (
                <li key={payment.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <PaymentLine payment={payment} />
                    {canCancel && !payment.cancelled && cancelTarget !== payment.id && (
                        <Button type="button" variant="outline" className="min-h-11" data-action-id={ENTITY_ACTION_IDS.vehiclePayableCancelPayment} onClick={() => onCancelTarget(payment.id)}>
                            {t('vehiclePayables.actions.cancelPayment')}
                        </Button>
                    )}
                    {cancelTarget === payment.id && (
                        <CancelForm payableId={payable.id} paymentId={payment.id} onDone={() => onCancelTarget(null)} />
                    )}
                </li>
            ))}
        </ul>
    )
}
