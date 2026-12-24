import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { usePostPurchaseInvoice } from '@/api/usePurchaseInvoices'
import type { PurchaseInvoice } from '@/api/types'
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createPurchaseInvoicePostActions } from '@/features/actions/purchase-invoice-post-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { getLockAwareErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'

/** Gross total minus the total printed on the paper bill; null when no document total was entered or both match. */
export function documentTotalDifference(invoice: Pick<PurchaseInvoice, 'total_amount' | 'document_total'>): number | null {
    if (invoice.document_total == null) return null
    const difference = Math.round((parseFloat(invoice.total_amount) - parseFloat(invoice.document_total)) * 100) / 100
    return Number.isFinite(difference) && difference !== 0 ? difference : null
}

/** AUT-1521: a member who may post but not edit (ACCOUNTING) posts a draft from the read-only view. */
export function PurchaseBillPostDraftButton({ invoice }: { invoice: PurchaseInvoice }) {
    const { t } = useTranslation('finance')
    const { t: tc } = useTranslation('common')
    const access = useAccess()
    const post = usePostPurchaseInvoice()
    const [open, setOpen] = useState(false)
    const difference = documentTotalDifference(invoice)
    const { postDraft } = useMemo(() => createPurchaseInvoicePostActions(t), [t])
    const record = useMemo(() => ({ id: invoice.id, status: invoice.status }), [invoice.id, invoice.status])
    const runContext = useMemo(() => ({ run: () => setOpen(true) }), [])
    const list = useMemo(() => [postDraft], [postDraft])
    usePublishCurrentRecordActions('purchase_bill', record, list, runContext, access, invoice.vendor_invoice_number)

    const confirm = async () => {
        try {
            await post.mutateAsync({ id: invoice.id, acknowledgeTotalDifference: difference !== null })
            toast.success(t('purchaseBills.form.toast.billPosted'))
        } catch (error: unknown) {
            toast.error(
                getLockAwareErrorMessage(
                    error,
                    tc('apiErrors.purchaseInvoices.postFailed'),
                    t('purchaseBills.form.toast.periodLockedHint'),
                ),
            )
        }
    }

    return (
        <>
            <RegistryActionButton
                action={postDraft}
                record={record}
                runContext={runContext}
                access={access}
                variant="default"
                loading={post.isPending}
                className="max-md:min-h-11"
            />
            <AlertDialog open={open} onOpenChange={setOpen}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{t('purchaseBills.form.postConfirmTitle')}</AlertDialogTitle>
                        <AlertDialogDescription>
                            {difference === null
                                ? t('purchaseBills.form.postConfirmDescription')
                                : t('purchaseBills.form.postDifferenceDescription', { difference: formatCurrency(difference) })}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>{t('actions.cancel')}</AlertDialogCancel>
                        <AlertDialogAction onClick={() => void confirm()}>{difference === null ? t('actions.postBill') : t('purchaseBills.form.postAnyway')}</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    )
}
