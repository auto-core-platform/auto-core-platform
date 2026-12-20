import { useCallback, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import type { PurchaseInvoice } from '@/api/types'
import { useCancelPurchaseInvoice, useCopyPurchaseInvoiceAsDraft } from '@/api/usePurchaseInvoices'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { createPurchaseInvoiceCancelActions } from '@/features/actions/purchase-invoice-cancel-actions'
import { getErrorMessage, getLockAwareErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'

type CancelUser = PurchaseInvoice['cancelled_by_user']

function userName(user: CancelUser | undefined): string {
    if (!user) return ''
    return [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email
}

function CancelBillDialog({ invoiceId, open, onClose }: { invoiceId: string; open: boolean; onClose: () => void }) {
    const { t } = useTranslation('finance')
    const cancelMutation = useCancelPurchaseInvoice()
    const [reason, setReason] = useState('')
    const [error, setError] = useState<string | null>(null)

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault()
        if (cancelMutation.isPending) return
        if (!reason.trim()) {
            setError(t('purchaseBills.cancel.reasonRequired'))
            return
        }
        try {
            await cancelMutation.mutateAsync({ id: invoiceId, reason: reason.trim() })
            toast.success(t('purchaseBills.cancel.done'))
            onClose()
        } catch (err) {
            setError(getLockAwareErrorMessage(err, t('purchaseBills.cancel.failed'), t('purchaseBills.cancel.periodLockedHint')))
        }
    }

    return (
        <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
            <DialogContent className="sm:max-w-[425px]" aria-describedby={undefined}>
                <DialogHeader>
                    <DialogTitle>{t('purchaseBills.cancel.title')}</DialogTitle>
                </DialogHeader>
                <p className="text-sm text-muted-foreground">{t('purchaseBills.cancel.effect')}</p>
                <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                    <div className="space-y-2">
                        <Label htmlFor="bill-cancel-reason">{t('purchaseBills.cancel.reason')}</Label>
                        <Input
                            id="bill-cancel-reason"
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
                            {t('purchaseBills.cancel.confirm')}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}

function useCopyAsDraft(invoiceId: string) {
    const { t } = useTranslation('finance')
    const navigate = useNavigate()
    const { mutateAsync, isPending } = useCopyPurchaseInvoiceAsDraft()
    const run = useCallback(async () => {
        if (isPending) return
        try {
            const draft = await mutateAsync(invoiceId)
            toast.success(t('purchaseBills.cancel.copied'))
            navigate(`/purchase-bills/${draft.id}`)
        } catch (err) {
            toast.error(getErrorMessage(err, t('purchaseBills.cancel.copyFailed')))
        }
    }, [isPending, mutateAsync, invoiceId, navigate, t])
    return { run, isPending }
}

/** A bill with payments cannot be cancelled before its payments are: the hint says so. */
function needsPaymentCancelFirst(status: string, activePaymentCount: number): boolean {
    return status === 'PAID' || (status === 'POSTED' && activePaymentCount > 0)
}

/** "Stornieren" of a posted, unpaid bill and "Als Entwurf kopieren" of a cancelled one: page buttons and Cmd+K. */
export function PurchaseBillCancelControls({ invoice }: { invoice: PurchaseInvoice }) {
    const { t } = useTranslation('finance')
    const access = useAccess()
    const copy = useCopyAsDraft(invoice.id)
    const [dialogOpen, setDialogOpen] = useState(false)
    const actions = useMemo(() => createPurchaseInvoiceCancelActions(t), [t])
    const activePaymentCount = (invoice.payments ?? []).filter((payment) => !payment.cancelled_at).length
    const record = useMemo(
        () => ({ id: invoice.id, status: invoice.status, activePaymentCount }),
        [invoice.id, invoice.status, activePaymentCount],
    )
    const cancelList = useMemo(() => [actions.cancel], [actions])
    const copyList = useMemo(() => [actions.copyAsDraft], [actions])
    const cancelContext = useMemo(() => ({ run: () => setDialogOpen(true) }), [])
    const copyContext = useMemo(() => ({ run: () => void copy.run() }), [copy])
    usePublishCurrentRecordActions('purchase_bill', record, cancelList, cancelContext, access, invoice.vendor_invoice_number)
    usePublishCurrentRecordActions('purchase_bill', record, copyList, copyContext, access, invoice.vendor_invoice_number)

    return (
        <>
            {needsPaymentCancelFirst(invoice.status, activePaymentCount) && (
                <InfoHint label={t('purchaseBills.cancel.paidHintLabel')} data-testid="purchase-bill-cancel-hint">
                    {t('purchaseBills.cancel.paidHint')}
                </InfoHint>
            )}
            <RegistryActionButton
                action={actions.cancel}
                record={record}
                runContext={cancelContext}
                access={access}
                variant="outline"
                className="max-md:min-h-11"
            />
            <RegistryActionButton
                action={actions.copyAsDraft}
                record={record}
                runContext={copyContext}
                access={access}
                variant="default"
                loading={copy.isPending}
                className="max-md:min-h-11"
            />
            <CancelBillDialog key={dialogOpen ? 'open' : 'closed'} invoiceId={invoice.id} open={dialogOpen} onClose={() => setDialogOpen(false)} />
        </>
    )
}

/** History entry of a cancelled bill: who, when and why. */
export function PurchaseBillCancelledNotice({ invoice }: { invoice: PurchaseInvoice }) {
    const { t } = useTranslation('finance')
    if (invoice.status !== 'CANCELLED' || !invoice.cancelled_at) return null
    return (
        <section className="bg-card rounded-lg border p-6" aria-labelledby="purchase-cancel-heading" data-testid="purchase-bill-cancelled">
            <h2 id="purchase-cancel-heading" className="text-lg font-semibold">
                {t('purchaseBills.cancel.history')}
            </h2>
            <p className="mt-2 text-sm">
                {t('purchaseBills.cancel.cancelledBy', {
                    user: userName(invoice.cancelled_by_user) || t('placeholders.missing', { ns: 'common' }),
                    date: formatDateTime(invoice.cancelled_at),
                })}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">{invoice.cancel_reason}</p>
        </section>
    )
}
