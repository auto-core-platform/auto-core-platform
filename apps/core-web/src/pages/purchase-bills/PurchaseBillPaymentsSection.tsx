import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import type { PurchaseInvoice, PurchaseInvoicePayment } from '@/api/types'
import { useCancelPurchaseInvoicePayment } from '@/api/usePurchaseInvoices'
import { Button } from '@/components/ui/button'
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { createPurchaseInvoicePaymentActions } from '@/features/actions/purchase-invoice-payment-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { parseLocalDate } from '@/lib/date-utils'
import { formatCurrency, formatDate } from '@/lib/format'

type PaymentUser = PurchaseInvoicePayment['recorded_by_user']

function userName(user: PaymentUser | undefined): string {
    if (!user) return ''
    const name = [user.firstName, user.lastName].filter(Boolean).join(' ')
    return name || user.email
}

function CancelPaymentDialog({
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
    const [reason, setReason] = useState('')
    const [error, setError] = useState<string | null>(null)

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault()
        if (!payment || cancelMutation.isPending) return
        if (!reason.trim()) {
            setError(t('purchaseBills.payment.errors.reasonRequired'))
            return
        }
        try {
            await cancelMutation.mutateAsync({ id: invoiceId, paymentId: payment.id, reason: reason.trim() })
            toast.success(t('purchaseBills.payment.cancelled'))
            setReason('')
            setError(null)
            onClose()
        } catch (err) {
            setError(getErrorMessage(err, t('purchaseBills.payment.cancelFailed')))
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
                <form onSubmit={handleSubmit} className="space-y-4" noValidate>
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

/** Payment history of a bill: date, amount, Skonto, user; active payments can be cancelled with a reason. */
export function PurchaseBillPaymentsSection({ invoice }: { invoice: PurchaseInvoice }) {
    const { t } = useTranslation('finance')
    const access = useAccess()
    const payments = useMemo(() => invoice.payments ?? [], [invoice.payments])
    const [cancelTarget, setCancelTarget] = useState<PurchaseInvoicePayment | null>(null)
    const actions = useMemo(() => createPurchaseInvoicePaymentActions(t), [t])
    const active = payments.filter((payment) => !payment.cancelled_at)
    const record = useMemo(
        () => ({ id: invoice.id, status: invoice.status, activePaymentCount: active.length }),
        [invoice.id, invoice.status, active.length],
    )
    const latestActive = active[active.length - 1]
    const paletteContext = useMemo(
        () => ({ open: () => setCancelTarget(latestActive ?? null) }),
        [latestActive],
    )
    usePublishCurrentRecordActions(
        'purchase_bill', record, [actions.cancel], paletteContext, access, invoice.vendor_invoice_number,
    )

    if (payments.length === 0) return null

    return (
        <section className="bg-card rounded-lg border p-6" aria-labelledby="purchase-payments-heading">
            <h2 id="purchase-payments-heading" className="text-lg font-semibold">
                {t('purchaseBills.payment.history')}
            </h2>
            <ul className="mt-4 divide-y">
                {payments.map((payment) => {
                    const date = parseLocalDate(payment.paid_at)
                    const cancelled = Boolean(payment.cancelled_at)
                    return (
                        <li
                            key={payment.id}
                            className="flex flex-wrap items-center justify-between gap-2 py-3"
                            data-testid={`purchase-payment-${payment.id}`}
                        >
                            <div className={cancelled ? 'text-muted-foreground line-through' : undefined}>
                                <p className="font-medium">
                                    {date ? formatDate(date) : ''} · {formatCurrency(parseFloat(payment.amount))}
                                </p>
                                <p className="text-sm text-muted-foreground">
                                    {userName(payment.recorded_by_user)}
                                    {payment.vendor_credit_note &&
                                        ` · ${t('vendorCredit.offsetRow', { number: payment.vendor_credit_note.credit_number })}`}
                                    {parseFloat(payment.discount_amount) > 0 &&
                                        ` · ${t('purchaseBills.payment.discountShort', { amount: formatCurrency(parseFloat(payment.discount_amount)) })}`}
                                    {payment.note && ` · ${payment.note}`}
                                </p>
                            </div>
                            {cancelled ? (
                                <p className="text-sm text-muted-foreground">
                                    {t('purchaseBills.payment.cancelledBy', {
                                        user: userName(payment.cancelled_by_user),
                                        reason: payment.cancel_reason ?? '',
                                    })}
                                </p>
                            ) : (
                                <RegistryActionButton
                                    action={actions.cancel}
                                    record={record}
                                    runContext={{ open: () => setCancelTarget(payment) }}
                                    access={access}
                                    size="sm"
                                    showIcon={false}
                                    className="max-md:min-h-11"
                                />
                            )}
                        </li>
                    )
                })}
            </ul>
            <CancelPaymentDialog key={cancelTarget?.id ?? 'closed'} invoiceId={invoice.id} payment={cancelTarget} onClose={() => setCancelTarget(null)} />
        </section>
    )
}
