import { useMemo, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import type { PurchaseInvoice } from '@/api/types'
import { createPurchaseInvoiceDocumentActions } from '@/features/actions/purchase-invoice-document-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'

/** Offers the late upload in Cmd+K while the file button is on screen, and says that it works once (AUT-3266). */
export function PurchaseBillLateDocumentNote({
    invoice,
    inputRef,
}: {
    invoice: Pick<PurchaseInvoice, 'id' | 'status' | 'vendor_invoice_number'>
    inputRef: RefObject<HTMLInputElement | null>
}) {
    const { t } = useTranslation('finance')
    const access = useAccess()
    const list = useMemo(() => [createPurchaseInvoiceDocumentActions(t).attachDocument], [t])
    const record = useMemo(() => ({ id: invoice.id, status: invoice.status }), [invoice.id, invoice.status])
    const runContext = useMemo(() => ({ open: () => inputRef.current?.click() }), [inputRef])
    usePublishCurrentRecordActions('purchase_bill', record, list, runContext, access, invoice.vendor_invoice_number)

    return <p className="text-sm text-muted-foreground">{t('purchaseBills.document.onceOnly')}</p>
}
