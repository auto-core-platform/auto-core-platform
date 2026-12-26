import { useCallback, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import type { PurchaseInvoice } from '@/api/types'
import {
    useCancelPurchaseInvoice,
    useCopyPurchaseInvoiceAsDraft,
    useCreatePurchaseInvoiceCounterEntry,
} from '@/api/usePurchaseInvoices'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { InfoHint } from '@/components/ui/info-hint'
import { DateField } from '@/components/ui/date-field'
import { guardDateSave } from '@/components/ui/date-guard'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { createPurchaseInvoiceCancelActions } from '@/features/actions/purchase-invoice-cancel-actions'
import { getErrorBody, getErrorCode, getErrorMessage, getLockAwareErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'

type CancelUser = PurchaseInvoice['cancelled_by_user']

function userName(user: CancelUser | undefined): string {
    if (!user) return ''
    return [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email
}

/** First calendar day after the lock date (YYYY-MM-DD), e.g. 2026-11-30 -> 2026-12-01. */
function nextOpenDayAfter(lockDay: string): string {
    const day = lockDay.slice(0, 10)
    const parsed = new Date(`${day}T00:00:00.000Z`)
    if (Number.isNaN(parsed.getTime())) return new Date().toISOString().slice(0, 10)
    parsed.setUTCDate(parsed.getUTCDate() + 1)
    return parsed.toISOString().slice(0, 10)
}

function CancelBillDialog({ invoiceId, open, onClose }: { invoiceId: string; open: boolean; onClose: () => void }) {
    const { t } = useTranslation('finance')
    const navigate = useNavigate()
    const cancelMutation = useCancelPurchaseInvoice()
    const counterEntryMutation = useCreatePurchaseInvoiceCounterEntry()
    const [reason, setReason] = useState('')
    const [error, setError] = useState<string | null>(null)
    const [lockedDay, setLockedDay] = useState<string | null>(null)
    const [counterEntryDate, setCounterEntryDate] = useState('')

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault()
        // Enter after the lock message creates the counter-entry, not another cancel.
        if (lockedDay) return guardedCounterEntry()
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
            if (getErrorCode(err) === 'FISCAL_PERIOD_LOCKED') {
                const body = getErrorBody(err) as { lockDay?: unknown } | undefined
                const lockDayValue = typeof body?.lockDay === 'string' ? body.lockDay : ''
                setLockedDay(lockDayValue || 'locked')
                setCounterEntryDate((prev) => prev || nextOpenDayAfter(lockDayValue))
            }
        }
    }

    const handleCounterEntry = async () => {
        if (counterEntryMutation.isPending) return
        if (!reason.trim()) {
            setError(t('purchaseBills.cancel.reasonRequired'))
            return
        }
        try {
            const created = await counterEntryMutation.mutateAsync({
                id: invoiceId,
                invoiceDate: counterEntryDate,
                reason: reason.trim(),
            })
            toast.success(t('purchaseBills.counterEntry.done'))
            onClose()
            navigate(`/purchase-bills/${created.id}`)
        } catch (err) {
            setError(getLockAwareErrorMessage(err, t('purchaseBills.counterEntry.failed'), t('purchaseBills.form.toast.periodLockedHint')))
        }
    }

    // An unreadable date text must not post the counter-entry with the previous date.
    const guardedCounterEntry = guardDateSave(handleCounterEntry)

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
                    {lockedDay && (
                        <div className="space-y-2 rounded-md border bg-muted/40 p-3">
                            <Label htmlFor="bill-counter-entry-date">{t('purchaseBills.counterEntry.dateLabel')}</Label>
                            <DateField
                                id="bill-counter-entry-date"
                                className="max-sm:min-h-11"
                                value={counterEntryDate}
                                onChange={setCounterEntryDate}
                            />
                        </div>
                    )}
                    <DialogFooter>
                        <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={onClose}>
                            {t('actions.cancel')}
                        </Button>
                        {lockedDay ? (
                            <Button
                                type="button"
                                className="max-sm:min-h-11"
                                disabled={counterEntryMutation.isPending || !counterEntryDate}
                                onClick={guardedCounterEntry}
                            >
                                {t('purchaseBills.counterEntry.confirm')}
                            </Button>
                        ) : (
                            <Button type="submit" variant="destructive" className="max-sm:min-h-11" disabled={cancelMutation.isPending}>
                                {t('purchaseBills.cancel.confirm')}
                            </Button>
                        )}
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

/** Record the cancel actions are decided on: status, open payments and counter-entries. */
function useCancelRecord(invoice: PurchaseInvoice) {
    const activePaymentCount = (invoice.payments ?? []).filter((payment) => !payment.cancelled_at).length
    const hasReversal = (invoice.reversals?.length ?? 0) > 0
    const isCounterEntry = Boolean(invoice.reverses_invoice_id)
    const record = useMemo(
        () => ({ id: invoice.id, status: invoice.status, activePaymentCount, hasReversal, isCounterEntry }),
        [invoice.id, invoice.status, activePaymentCount, hasReversal, isCounterEntry],
    )
    return { activePaymentCount, record }
}

/** "Stornieren" of a posted, unpaid bill and "Als Entwurf kopieren" of a cancelled one: page buttons and Cmd+K. */
export function PurchaseBillCancelControls({ invoice }: { invoice: PurchaseInvoice }) {
    const { t } = useTranslation('finance')
    const access = useAccess()
    const copy = useCopyAsDraft(invoice.id)
    const [dialogOpen, setDialogOpen] = useState(false)
    const actions = useMemo(() => createPurchaseInvoiceCancelActions(t), [t])
    const { activePaymentCount, record } = useCancelRecord(invoice)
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

/** History entry of a cancelled bill (who, when, why) and links to counter-entries (AUT-2878). */
export function PurchaseBillCancelledNotice({ invoice }: { invoice: PurchaseInvoice }) {
    const { t } = useTranslation('finance')
    const reverses = invoice.reverses_invoice
    const reversals = invoice.reversals ?? []
    const isCancelled = invoice.status === 'CANCELLED' && Boolean(invoice.cancelled_at)
    if (!isCancelled && !reverses && reversals.length === 0) return null

    return (
        <section className="bg-card rounded-lg border p-6 space-y-2" aria-labelledby="purchase-cancel-heading" data-testid="purchase-bill-cancelled">
            <h2 id="purchase-cancel-heading" className="text-lg font-semibold">
                {t('purchaseBills.cancel.history')}
            </h2>
            {isCancelled && invoice.cancelled_at && (
                <>
                    <p className="text-sm">
                        {t(invoice.invoice_number ? 'purchaseBills.cancel.cancelledBy' : 'purchaseBills.differences.returnedBy', {
                            user: userName(invoice.cancelled_by_user) || t('placeholders.missing', { ns: 'common' }),
                            date: formatDateTime(invoice.cancelled_at),
                        })}
                    </p>
                    <p className="text-sm text-muted-foreground">{invoice.cancel_reason}</p>
                </>
            )}
            {reverses && (
                <p className="text-sm">
                    <Link to={`/purchase-bills/${reverses.id}`} className="underline underline-offset-4 hover:text-primary">
                        {t('purchaseBills.counterEntry.reversesNotice', {
                            number: reverses.invoice_number || reverses.vendor_invoice_number,
                        })}
                    </Link>
                    {invoice.cancel_reason && (
                        <span className="block mt-1 text-muted-foreground">{invoice.cancel_reason}</span>
                    )}
                </p>
            )}
            {reversals.map((rev) => (
                <p key={rev.id} className="text-sm">
                    <Link to={`/purchase-bills/${rev.id}`} className="underline underline-offset-4 hover:text-primary">
                        {t('purchaseBills.counterEntry.reversedByNotice', {
                            number: rev.invoice_number || rev.vendor_invoice_number,
                        })}
                    </Link>
                </p>
            ))}
        </section>
    )
}
