import type { TFunction } from 'i18next'
import { Upload } from 'lucide-react'
import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type PurchaseInvoiceDocumentRecord = { id: string; pageCount: number }
export type PurchaseInvoiceDocumentRunContext = { run: () => void }

/** Uploads the pages waiting on a draft bill's document card (AUT-3268): card button and Cmd+K share it. */
export function createPurchaseInvoiceDocumentActions(t: TFunction<'finance'>) {
  const uploadPages: EntityActionDefinition<PurchaseInvoiceDocumentRecord, PurchaseInvoiceDocumentRunContext> = {
    id: ENTITY_ACTION_IDS.purchaseInvoiceUploadDocument,
    kind: 'run',
    label: t('purchaseBills.document.upload'),
    icon: Upload,
    isAllowed: (access) => can(access, 'purchase.invoice.update'),
    isEnabled: (record) => record.pageCount > 0,
    run: (_record, context) => context.run(),
  }
  return { uploadPages }
}
