import type { TFunction } from 'i18next'
import { Upload } from 'lucide-react'
import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type PurchaseInvoiceDocumentRecord = { id: string; pageCount: number }
export type PurchaseInvoiceDocumentRunContext = { run: () => void }
export type PurchaseInvoiceLateDocumentRecord = { id: string; status: string }
export type PurchaseInvoiceLateDocumentRunContext = { open: () => void }

export function createPurchaseInvoiceDocumentActions(t: TFunction<'finance'>) {
    /** Uploads the pages waiting on the bill's document card (AUT-3268): card button and Cmd+K share it. */
    const uploadPages: EntityActionDefinition<PurchaseInvoiceDocumentRecord, PurchaseInvoiceDocumentRunContext> = {
        id: ENTITY_ACTION_IDS.purchaseInvoiceUploadDocument,
        kind: 'run',
        label: t('purchaseBills.document.upload'),
        icon: Upload,
        isAllowed: (access) => can(access, 'purchase.invoice.update'),
        isEnabled: (record) => record.pageCount > 0,
        run: (_record, context) => context.run(),
    }
    /** Hand in the original document of a posted bill (AUT-3266): file button and Cmd+K share it. */
    const attachDocument: EntityActionDefinition<PurchaseInvoiceLateDocumentRecord, PurchaseInvoiceLateDocumentRunContext> = {
        id: ENTITY_ACTION_IDS.purchaseInvoiceAttachDocument,
        kind: 'dialog',
        label: t('purchaseBills.document.attachLate'),
        searchKeywords: 'beleg nachreichen hochladen attach document upload receipt',
        isAllowed: (access) => can(access, 'purchase.invoice.update'),
        isEnabled: (invoice) => invoice.status === 'POSTED' || invoice.status === 'PAID',
        run: (_invoice, context) => context.open(),
    }
    return { uploadPages, attachDocument }
}
