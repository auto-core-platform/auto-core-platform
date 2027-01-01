import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { format } from 'date-fns'
import { toast } from 'sonner'
import { useRecordVehiclePayment, type RecordVehiclePayment, type VehiclePayableDetail } from '@/api/vehicle-payables'
import { Button } from '@/components/ui/button'
import { useBookingLock } from '@/api/usePostingLock'
import { guardDateSubmit } from '@/components/ui/date-field'
import { BookingDateField } from '@/features/posting-date/BookingDateField'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { MoneyInput } from '@/components/ui/money-input'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { amountToText } from '@/lib/amount-input'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { cn } from '@/lib/utils'
import { paymentBlockReason, toPayment, type PaymentValues } from './vehicle-payment-values'

const REASON_ID = 'vehicle-payment-reason'
const SELECT_CLASS = 'min-h-11 w-full rounded-md border border-input bg-background px-3'

export function VehiclePayablePaymentForm({ payable, onDone }: { payable: VehiclePayableDetail; onDone: () => void }) {
    const { t } = useTranslation('finance')
    const record = useRecordVehiclePayment(payable.id)
    const lock = useBookingLock({ vehiclePurchaseId: payable.id })
    const today = format(new Date(), 'yyyy-MM-dd')
    const [values, setValues] = useState<PaymentValues>(() => ({
        method: (payable.methods[0] ?? 'BANK_TRANSFER') as RecordVehiclePayment['method'],
        amount: amountToText(payable.seller_open_amount),
        paidAt: today,
        receiptNumber: '',
        invoiceId: '',
        note: '',
    }))
    const set = (patch: Partial<PaymentValues>) => setValues((previous) => ({ ...previous, ...patch }))
    const reason = paymentBlockReason(values, payable)
    const reasonText = reason ? t(`vehiclePayables.form.reason.${reason}`) : null

    // An offset takes at most what the invoice still owes; the rest is paid out.
    const chooseInvoice = (invoiceId: string) => {
        const invoice = payable.offset_invoices.find((row) => row.id === invoiceId)
        set({
            invoiceId,
            ...(invoice ? { amount: amountToText(Math.min(Number(invoice.outstanding), Number(payable.seller_open_amount))) } : {}),
        })
    }

    const submit = guardDateSubmit(() => {
        if (reason) return
        record.mutate(toPayment(values), {
            onSuccess: () => {
                toast.success(t('vehiclePayables.form.saved'))
                onDone()
            },
        })
    })

    return (
        <form onSubmit={submit} className="space-y-3 rounded-lg border p-3" aria-label={t('vehiclePayables.actions.recordPayment')}>
            <div className="space-y-1">
                <Label htmlFor="vehicle-payment-method" className={REQUIRED_LABEL_CLASS}>{t('vehiclePayables.form.method')}</Label>
                <select
                    id="vehicle-payment-method"
                    className={cn(SELECT_CLASS, mobileNativeSelectClass)}
                    aria-required="true"
                    value={values.method}
                    onChange={(event) => set({ method: event.target.value as PaymentValues['method'], invoiceId: '' })}
                >
                    {payable.methods.map((method) => (
                        <option key={method} value={method}>{t(`vehiclePayables.method.${method as PaymentValues['method']}`)}</option>
                    ))}
                </select>
            </div>
            {values.method === 'OFFSET' && (
                <div className="space-y-1">
                    <Label htmlFor="vehicle-payment-invoice" className={REQUIRED_LABEL_CLASS}>{t('vehiclePayables.form.invoice')}</Label>
                    <select
                        id="vehicle-payment-invoice"
                        className={cn(SELECT_CLASS, mobileNativeSelectClass)}
                        aria-required="true"
                        value={values.invoiceId}
                        onChange={(event) => chooseInvoice(event.target.value)}
                    >
                        <option value="">{t('vehiclePayables.form.chooseInvoice')}</option>
                        {payable.offset_invoices.map((invoice) => (
                            <option key={invoice.id} value={invoice.id}>
                                {invoice.invoice_number} · {formatCurrency(Number(invoice.outstanding))}
                            </option>
                        ))}
                    </select>
                </div>
            )}
            <div className="space-y-1">
                <Label htmlFor="vehicle-payment-amount" className={REQUIRED_LABEL_CLASS}>{t('vehiclePayables.form.amount')}</Label>
                <MoneyInput id="vehicle-payment-amount" className="min-h-11" aria-required="true" value={values.amount} onValueChange={(amount) => set({ amount })} />
            </div>
            <div className="space-y-1">
                <Label htmlFor="vehicle-payment-date" className={REQUIRED_LABEL_CLASS}>{t('vehiclePayables.form.paidAt')}</Label>
                <BookingDateField lock={lock} id="vehicle-payment-date" required maxDate={today} value={values.paidAt} onChange={(paidAt) => set({ paidAt })} />
            </div>
            {values.method === 'CASH' && (
                <div className="space-y-1">
                    <Label htmlFor="vehicle-payment-receipt" className={REQUIRED_LABEL_CLASS}>{t('vehiclePayables.form.receiptNumber')}</Label>
                    <Input id="vehicle-payment-receipt" className="min-h-11" maxLength={64} aria-required="true" value={values.receiptNumber} onChange={(event) => set({ receiptNumber: event.target.value })} />
                </div>
            )}
            <div className="space-y-1">
                <Label htmlFor="vehicle-payment-note">{t('vehiclePayables.form.note')}</Label>
                <Input id="vehicle-payment-note" className="min-h-11" maxLength={500} value={values.note} onChange={(event) => set({ note: event.target.value })} />
            </div>
            {record.isError && <p role="alert" className="text-sm text-destructive">{getErrorMessage(record.error)}</p>}
            <Button type="submit" className="min-h-11 w-full" disabled={Boolean(reason) || record.isPending} aria-describedby={disabledReasonDescribedBy(REASON_ID, reasonText)}>
                {t('vehiclePayables.form.save')}
            </Button>
            <DisabledReason id={REASON_ID} reason={reasonText} />
        </form>
    )
}
