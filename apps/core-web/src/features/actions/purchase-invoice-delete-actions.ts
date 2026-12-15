import type { TFunction } from 'i18next'
import { Trash2 } from 'lucide-react'
import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type PurchaseInvoiceDeleteRecord = { id: string; status: string }

export type PurchaseInvoiceDeleteRunContext = { run: () => void }

/** "Entwurf löschen" of an open draft bill: the "…" menu item and Cmd+K share this definition. */
export function createPurchaseInvoiceDeleteDraftAction(t: TFunction<'finance'>) {
  const deleteDraft: EntityActionDefinition<PurchaseInvoiceDeleteRecord, PurchaseInvoiceDeleteRunContext> = {
    id: ENTITY_ACTION_IDS.purchaseInvoiceDeleteDraft,
    kind: 'dialog',
    label: t('purchaseBills.delete.title'),
    icon: Trash2,
    isAllowed: (access) => can(access, 'purchase.invoice.delete'),
    isEnabled: (invoice) => invoice.status === 'DRAFT',
    run: (_invoice, context) => context.run(),
  }
  return deleteDraft
}
