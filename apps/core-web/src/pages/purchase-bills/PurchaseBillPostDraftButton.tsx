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
import { getErrorMessage } from '@/lib/error-utils'

/** AUT-1521: a member who may post but not edit (ACCOUNTING) posts a draft from the read-only view. */
export function PurchaseBillPostDraftButton({ invoice }: { invoice: PurchaseInvoice }) {
    const { t } = useTranslation('finance')
    const { t: tc } = useTranslation('common')
    const access = useAccess()
    const post = usePostPurchaseInvoice()
    const [open, setOpen] = useState(false)
    const { postDraft } = useMemo(() => createPurchaseInvoicePostActions(t), [t])
    const record = useMemo(() => ({ id: invoice.id, status: invoice.status }), [invoice.id, invoice.status])
    const runContext = useMemo(() => ({ run: () => setOpen(true) }), [])
    const list = useMemo(() => [postDraft], [postDraft])
    usePublishCurrentRecordActions('purchase_bill', record, list, runContext, access, invoice.vendor_invoice_number)

    const confirm = async () => {
        try {
            await post.mutateAsync({ id: invoice.id, acknowledgeTotalDifference: false })
        } catch (error: unknown) {
            toast.error(getErrorMessage(error, tc('apiErrors.purchaseInvoices.postFailed')))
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
                        <AlertDialogDescription>{t('purchaseBills.form.postConfirmDescription')}</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>{t('actions.cancel')}</AlertDialogCancel>
                        <AlertDialogAction onClick={() => void confirm()}>{t('actions.postBill')}</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    )
}
