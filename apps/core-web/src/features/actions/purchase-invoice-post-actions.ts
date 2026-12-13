import type { TFunction } from 'i18next'
import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type PurchaseInvoicePostRecord = { id: string; status: string }
export type PurchaseInvoicePostRunContext = { run: () => void }

/** "Rechnung buchen" of a draft bill from the read-only view (AUT-1521): page button and Cmd+K share it. */
export function createPurchaseInvoicePostActions(t: TFunction<'finance'>) {
  const postDraft: EntityActionDefinition<PurchaseInvoicePostRecord, PurchaseInvoicePostRunContext> = {
    id: ENTITY_ACTION_IDS.purchaseInvoicePostDraft,
    kind: 'dialog',
    label: t('actions.postBill'),
    isAllowed: (access) => can(access, 'purchase.invoice.post'),
    isEnabled: (invoice) => invoice.status === 'DRAFT',
    run: (_invoice, context) => context.run(),
  }
  return { postDraft }
}
