import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { format } from 'date-fns'
import { usePayPurchaseInvoice } from '@/api/usePurchaseInvoices'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'
import {
    buildPaymentPayload,
    changePaymentValue,
    initialPaymentValues,
    withSkonto,
    type PaymentFormValues,
    type PaymentTerms,
} from './purchase-payment-form'
import { lockedPaymentPeriod } from './purchase-payment-lock'
import { PurchaseBillPaymentFields } from './PurchaseBillPaymentFields'
import { PurchaseBillPaymentSkonto } from './PurchaseBillPaymentSkonto'
import { usePaymentGate } from './usePaymentGate'
import { guardDateTextSubmit } from '@/components/ui/date-guard'
import { usePaymentRecordedToast } from './usePaymentRecordedToast'

type BillTerms = Omit<PaymentTerms, 'canOverrideSkonto'>

type Props = {
    open: boolean
    onOpenChange: (open: boolean) => void
    invoiceId: string
    openAmount: number
    /** Bill terms for the Skonto and date checks; the server checks again. */
    terms?: BillTerms
    /** Who gets the transfer, shown above the form. */
    payee?: React.ReactNode
    /** What to check before paying, e.g. another bank account in the e-invoice (AUT-4302). */
    notice?: React.ReactNode
}

/** "Zahlung erfassen": date (today), amount (open amount), optional Skonto and note. */
export function PurchaseBillPaymentDialog({ open, onOpenChange, invoiceId, openAmount, terms, payee, notice }: Props) {
    const { t } = useTranslation('finance')
    const payMutation = usePayPurchaseInvoice()
    const announceRecorded = usePaymentRecordedToast(invoiceId)
    const [values, setValues] = useState<PaymentFormValues>(() =>
        initialPaymentValues(format(new Date(), 'yyyy-MM-dd'), openAmount, terms),
    )
    const [error, setError] = useState<string | null>(null)

    // Reset only when the dialog opens: a refetch of the open amount must not overwrite typed input.
    const [wasOpen, setWasOpen] = useState(open)
    if (open !== wasOpen) {
        setWasOpen(open)
        if (open) {
            setValues(initialPaymentValues(format(new Date(), 'yyyy-MM-dd'), openAmount, terms))
            setError(null)
        }
    }

    const set = (key: keyof PaymentFormValues) => (value: string) =>
        setValues((v) => changePaymentValue(v, key, value, openAmount, terms))

    const { terms: fullTerms, blocker, reason: blockerReason, noteRequired } = usePaymentGate(values, openAmount, terms)

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault()
        if (payMutation.isPending) return
        const result = buildPaymentPayload(values, openAmount, fullTerms)
        if ('error' in result) {
            setError(t(`purchaseBills.payment.errors.${result.error}`, { open: formatCurrency(openAmount) }))
            return
        }
        setError(null)
        try {
            await payMutation.mutateAsync({ id: invoiceId, payload: result.payload })
            announceRecorded()
            onOpenChange(false)
        } catch (err) {
            const locked = lockedPaymentPeriod(err, values.paidAt)
            setError(
                locked
                    ? t('purchaseBills.payment.errors.periodLocked', locked)
                    : getErrorMessage(err, t('purchaseBills.payment.recordFailed')),
            )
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
                <form onSubmit={guardDateTextSubmit(handleSubmit)} className="space-y-4" noValidate>
                    {notice}
                    {payee}
                    {terms && (
                        <PurchaseBillPaymentSkonto
                            values={values}
                            openAmount={openAmount}
                            terms={terms}
                            onToggle={(on) => setValues((v) => withSkonto(v, openAmount, terms, on))}
                        />
                    )}
                    <PurchaseBillPaymentFields
                        values={values}
                        onChange={set}
                        invoiceId={invoiceId}
                        invoiceDate={terms?.invoiceDate}
                        noteRequired={noteRequired}
                    />
                    {error && (
                        <p role="alert" className="text-sm text-destructive">
                            {error}
                        </p>
                    )}
                    <DialogFooter>
                        <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={() => onOpenChange(false)}>
                            {t('actions.cancel')}
                        </Button>
                        <Button
                            type="submit"
                            className="max-sm:min-h-11"
                            disabled={payMutation.isPending || blocker !== null}
                            aria-busy={payMutation.isPending}
                            aria-describedby={disabledReasonDescribedBy('payment-save-reason', blockerReason)}
                        >
                            {t('purchaseBills.payment.save')}
                        </Button>
                    </DialogFooter>
                    <DisabledReason id="payment-save-reason" reason={blockerReason} className="text-right" />
                </form>
            </DialogContent>
        </Dialog>
    )
}
