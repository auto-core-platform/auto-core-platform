import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { PurchaseInvoicePayment } from '@/api/types'
import { useCancelPurchaseInvoicePayment } from '@/api/usePurchaseInvoices'
import { Button } from '@/components/ui/button'
import { guardDateTextSubmit } from '@/components/ui/date-guard'
import { usePostingLock } from '@/api/usePostingLock'
import { BookingDateField } from '@/features/posting-date/BookingDateField'
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { DEFAULT_SITE_TIMEZONE } from '@/lib/credit-note-date'
import { parseLocalDate } from '@/lib/date-utils'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatDate } from '@/lib/format'
import { formatLocalDateInZone } from '@/lib/format/timezone'
import { lockedPaymentPeriod } from './purchase-payment-lock'

/** "Zahlung stornieren": reason and the day of the cancellation, today by default (AUT-4614). */
export function CancelPaymentDialog({
    invoiceId,
    payment,
    onClose,
}: {
    invoiceId: string
    payment: PurchaseInvoicePayment | null
    onClose: () => void
}) {
    const { t } = useTranslation('finance')
    const cancelMutation = useCancelPurchaseInvoicePayment()
    const lock = usePostingLock({ billId: invoiceId }, payment !== null)
    const [reason, setReason] = useState('')
    const [day, setDay] = useState(() => formatLocalDateInZone(new Date(), DEFAULT_SITE_TIMEZONE))
    const [error, setError] = useState<string | null>(null)

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault()
        if (!payment || cancelMutation.isPending) return
        if (!reason.trim()) {
            setError(t('purchaseBills.payment.errors.reasonRequired'))
            return
        }
        if (!day) {
            setError(t('purchaseBills.payment.errors.dateRequired'))
            return
        }
        try {
            await cancelMutation.mutateAsync({ id: invoiceId, paymentId: payment.id, reason: reason.trim(), cancelledOn: day })
            toast.success(t('purchaseBills.payment.cancelled'))
            setReason('')
            setError(null)
            onClose()
        } catch (err) {
            const locked = lockedPaymentPeriod(err, day)
            setError(
                locked
                    ? t('purchaseBills.payment.errors.cancelPeriodLocked', locked)
                    : getErrorMessage(err, t('purchaseBills.payment.cancelFailed')),
            )
        }
    }

    return (
        <Dialog open={payment !== null} onOpenChange={(next) => !next && onClose()}>
            <DialogContent className="sm:max-w-[425px]" aria-describedby={undefined}>
                <DialogHeader>
                    <DialogTitle>{t('purchaseBills.payment.cancelTitle')}</DialogTitle>
                </DialogHeader>
                {payment && (
                    <p className="text-sm text-muted-foreground" data-testid="purchase-payment-cancel-target">
                        {(() => {
                            const date = parseLocalDate(payment.paid_at)
                            return `${date ? formatDate(date) : ''} · ${formatCurrency(parseFloat(payment.amount))}`
                        })()}
                    </p>
                )}
                <form onSubmit={guardDateTextSubmit(handleSubmit)} className="space-y-4" noValidate>
                    <div className="space-y-2">
                        <Label htmlFor="payment-cancel-date" className={REQUIRED_LABEL_CLASS}>
                            {t('purchaseBills.payment.cancelDate')}
                        </Label>
                        <BookingDateField
                            lock={lock}
                            value={day}
                            onChange={setDay}
                            minDate={payment?.paid_at.slice(0, 10)}
                            id="payment-cancel-date"
                            required
                            aria-label={t('purchaseBills.payment.cancelDate')}
                        />
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="payment-cancel-reason">{t('purchaseBills.payment.cancelReason')}</Label>
                        <Input
                            id="payment-cancel-reason"
                            maxLength={500}
                            className="max-sm:min-h-11"
                            value={reason}
                            onChange={(e) => setReason(e.target.value)}
                        />
                    </div>
                    {error && (
                        <p role="alert" className="text-sm text-destructive">
                            {error}
                        </p>
                    )}
                    <DialogFooter>
                        <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={onClose}>
                            {t('actions.cancel')}
                        </Button>
                        <Button type="submit" variant="destructive" className="max-sm:min-h-11" disabled={cancelMutation.isPending}>
                            {t('purchaseBills.payment.cancelConfirm')}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}
