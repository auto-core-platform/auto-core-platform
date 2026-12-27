import type { TFunction } from 'i18next'
import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type PurchaseInvoiceDocumentRecord = { id: string; status: string }
export type PurchaseInvoiceDocumentRunContext = { open: () => void }

/** Hand in the original document of a posted bill (AUT-3266): file button and Cmd+K share it. */
export function createPurchaseInvoiceDocumentActions(t: TFunction<'finance'>) {
    const attachDocument: EntityActionDefinition<PurchaseInvoiceDocumentRecord, PurchaseInvoiceDocumentRunContext> = {
        id: ENTITY_ACTION_IDS.purchaseInvoiceAttachDocument,
        kind: 'dialog',
        label: t('purchaseBills.document.attachLate'),
        searchKeywords: 'beleg nachreichen hochladen attach document upload receipt',
        isAllowed: (access) => can(access, 'purchase.invoice.update'),
        isEnabled: (invoice) => invoice.status === 'POSTED' || invoice.status === 'PAID',
        run: (_invoice, context) => context.open(),
    }
    return { attachDocument }
}
