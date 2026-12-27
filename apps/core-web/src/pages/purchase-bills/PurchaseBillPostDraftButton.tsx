import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { usePostPurchaseInvoice, useReturnPurchaseInvoice } from '@/api/usePurchaseInvoices'
import type { PurchaseInvoice } from '@/api/types'
import {
    AlertDialog,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createPurchaseInvoicePostActions } from '@/features/actions/purchase-invoice-post-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { BillDifferenceFields, useDifferenceDecision } from '@/features/purchase-bills/components/BillDifferenceFields'
import { BillPostFooter } from '@/features/purchase-bills/components/BillPostFooter'
import { MissingDocumentNotice } from '@/features/purchase-bills/components/MissingDocumentNotice'
import { getErrorMessage, getLockAwareErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'

/** Gross total minus the total printed on the paper bill; null when no document total was entered or both match. */
export function documentTotalDifference(invoice: Pick<PurchaseInvoice, 'total_amount' | 'document_total'>): number | null {
    if (invoice.document_total == null) return null
    const difference = Math.round((parseFloat(invoice.total_amount) - parseFloat(invoice.document_total)) * 100) / 100
    return Number.isFinite(difference) && difference !== 0 ? difference : null
}

/** The confirmation of the read-only post button, with the choice per difference (AUT-4594). */
function PostDraftDialog({
    invoice,
    post,
    open,
    onOpenChange,
}: {
    invoice: PurchaseInvoice
    post: ReturnType<typeof usePostPurchaseInvoice>
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const { t } = useTranslation('finance')
    const { t: tc } = useTranslation('common')
    const difference = documentTotalDifference(invoice)
    const differences = invoice.differences ?? []
    const decision = useDifferenceDecision(differences, open)
    const returnBill = useReturnPurchaseInvoice()

    const confirm = async () => {
        try {
            await post.mutateAsync({
                id: invoice.id,
                acknowledgeTotalDifference: difference !== null,
                ...(differences.length ? { differences: decision.choices() } : {}),
            })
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

    const sendBack = async (reason: string) => {
        try {
            await returnBill.mutateAsync({ id: invoice.id, reason })
            toast.success(t('purchaseBills.differences.returned'))
        } catch (error: unknown) {
            toast.error(getErrorMessage(error, t('purchaseBills.differences.returnFailed')))
        }
    }

    return (
        <AlertDialog open={open} onOpenChange={onOpenChange}>
            <AlertDialogContent className="max-h-[90dvh] overflow-y-auto">
                <AlertDialogHeader>
                    <AlertDialogTitle>{t('purchaseBills.form.postConfirmTitle')}</AlertDialogTitle>
                    <AlertDialogDescription>
                        {difference === null
                            ? t('purchaseBills.form.postConfirmDescription')
                            : t('purchaseBills.form.postDifferenceDescription', { difference: formatCurrency(difference) })}
                    </AlertDialogDescription>
                    <MissingDocumentNotice invoice={invoice} />
                </AlertDialogHeader>
                <BillDifferenceFields differences={differences} decision={decision} />
                <BillPostFooter
                    decision={decision}
                    pending={post.isPending || returnBill.isPending}
                    postLabel={difference === null ? t('actions.postBill') : t('purchaseBills.form.postAnyway')}
                    onPost={() => void confirm()}
                    onReturn={(reason) => void sendBack(reason)}
                />
            </AlertDialogContent>
        </AlertDialog>
    )
}

/** AUT-1521: a member who may post but not edit (ACCOUNTING) posts a draft from the read-only view. */
export function PurchaseBillPostDraftButton({ invoice }: { invoice: PurchaseInvoice }) {
    const { t } = useTranslation('finance')
    const access = useAccess()
    const post = usePostPurchaseInvoice()
    const [open, setOpen] = useState(false)
    const { postDraft } = useMemo(() => createPurchaseInvoicePostActions(t), [t])
    const record = useMemo(() => ({ id: invoice.id, status: invoice.status }), [invoice.id, invoice.status])
    const runContext = useMemo(() => ({ run: () => setOpen(true) }), [])
    const list = useMemo(() => [postDraft], [postDraft])
    usePublishCurrentRecordActions('purchase_bill', record, list, runContext, access, invoice.vendor_invoice_number)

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
            <PostDraftDialog invoice={invoice} post={post} open={open} onOpenChange={setOpen} />
        </>
    )
}
