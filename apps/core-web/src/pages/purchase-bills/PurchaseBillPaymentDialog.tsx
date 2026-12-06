import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { format } from 'date-fns'
import { toast } from 'sonner'
import { usePayPurchaseInvoice } from '@/api/usePurchaseInvoices'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'
import {
    buildPaymentPayload,
    initialPaymentValues,
    type PaymentFormValues,
} from './purchase-payment-form'

type Props = {
    open: boolean
    onOpenChange: (open: boolean) => void
    invoiceId: string
    openAmount: number
}

/** "Zahlung erfassen": date (today), amount (open amount), optional Skonto and note. */
export function PurchaseBillPaymentDialog({ open, onOpenChange, invoiceId, openAmount }: Props) {
    const { t } = useTranslation('finance')
    const payMutation = usePayPurchaseInvoice()
    const [values, setValues] = useState<PaymentFormValues>(() =>
        initialPaymentValues(format(new Date(), 'yyyy-MM-dd'), openAmount),
    )
    const [error, setError] = useState<string | null>(null)

    // Reset only when the dialog opens: a refetch of the open amount must not overwrite typed input.
    const [wasOpen, setWasOpen] = useState(open)
    if (open !== wasOpen) {
        setWasOpen(open)
        if (open) {
            setValues(initialPaymentValues(format(new Date(), 'yyyy-MM-dd'), openAmount))
            setError(null)
        }
    }

    const set = (key: keyof PaymentFormValues) => (value: string) => setValues((v) => ({ ...v, [key]: value }))

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault()
        if (payMutation.isPending) return
        const result = buildPaymentPayload(values, openAmount)
        if ('error' in result) {
            setError(t(`purchaseBills.payment.errors.${result.error}`, { open: formatCurrency(openAmount) }))
            return
        }
        setError(null)
        try {
            await payMutation.mutateAsync({ id: invoiceId, payload: result.payload })
            toast.success(t('purchaseBills.payment.recorded'))
            onOpenChange(false)
        } catch (err) {
            setError(getErrorMessage(err, t('purchaseBills.payment.recordFailed')))
        }
    }

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-[425px]" aria-describedby={undefined}>
                <DialogHeader>
                    <DialogTitle>{t('purchaseBills.payment.title')}</DialogTitle>
                    <p className="text-sm text-muted-foreground">
                        {t('purchaseBills.payment.open', { amount: formatCurrency(openAmount) })}
                    </p>
                </DialogHeader>
                <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                    <div className="space-y-2">
                        <Label htmlFor="payment-date">{t('purchaseBills.payment.date')}</Label>
                        <DateField value={values.paidAt} onChange={set('paidAt')} aria-label={t('purchaseBills.payment.date')} />
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="payment-amount">{t('purchaseBills.payment.amount')}</Label>
                        <Input
                            id="payment-amount"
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
                        <Label htmlFor="payment-note">{t('purchaseBills.payment.note')}</Label>
                        <Input
                            id="payment-note"
                            maxLength={500}
                            className="max-sm:min-h-11"
                            value={values.note}
                            onChange={(e) => set('note')(e.target.value)}
                        />
                    </div>
                    {error && (
                        <p role="alert" className="text-sm text-destructive">
                            {error}
                        </p>
                    )}
                    <DialogFooter>
                        <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={() => onOpenChange(false)}>
                            {t('actions.cancel')}
                        </Button>
                        <Button type="submit" className="max-sm:min-h-11" disabled={payMutation.isPending} aria-busy={payMutation.isPending}>
                            {t('purchaseBills.payment.save')}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}
