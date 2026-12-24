import type { TFunction } from 'i18next'
import { Ban, Copy } from 'lucide-react'
import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type PurchaseInvoiceCancelRecord = {
  id: string
  status: string
  /** Number of payments that still count (not cancelled). */
  activePaymentCount: number
  /** True when a counter-entry already reverses this bill. */
  hasReversal?: boolean
  /** True when the bill is itself a counter-entry; it can be neither cancelled nor copied. */
  isCounterEntry?: boolean
}

export type PurchaseInvoiceCancelRunContext = { run: () => void }

/** "Stornieren" (posted, unpaid bill) and "Als Entwurf kopieren" (cancelled or reversed bill): page buttons and Cmd+K share these. */
export function createPurchaseInvoiceCancelActions(t: TFunction<'finance'>) {
  const cancel: EntityActionDefinition<PurchaseInvoiceCancelRecord, PurchaseInvoiceCancelRunContext> = {
    id: ENTITY_ACTION_IDS.purchaseInvoiceCancel,
    kind: 'dialog',
    label: t('purchaseBills.cancel.action'),
    icon: Ban,
    isAllowed: (access) => can(access, 'purchase.invoice.post'),
    isEnabled: (invoice) => invoice.status === 'POSTED' && invoice.activePaymentCount === 0 && !invoice.hasReversal && !invoice.isCounterEntry,
    run: (_invoice, context) => context.run(),
  }
  const copyAsDraft: EntityActionDefinition<PurchaseInvoiceCancelRecord, PurchaseInvoiceCancelRunContext> = {
    id: ENTITY_ACTION_IDS.purchaseInvoiceCopyAsDraft,
    kind: 'run',
    label: t('purchaseBills.cancel.copyAsDraft'),
    icon: Copy,
    isAllowed: (access) => can(access, 'purchase.invoice.create'),
    isEnabled: (invoice) => invoice.status === 'CANCELLED' || Boolean(invoice.hasReversal),
    run: (_invoice, context) => context.run(),
  }
  return { cancel, copyAsDraft }
}
