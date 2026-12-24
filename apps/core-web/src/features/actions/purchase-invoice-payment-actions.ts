import type { TFunction } from 'i18next'
import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type PurchaseInvoicePaymentRecord = {
  id: string
  status: string
  /** Number of payments that still count (not cancelled). */
  activePaymentCount: number
  /** AUT-2878: a bill with a counter-entry, and the counter-entry itself, take no payment. */
  isSettledByCounterEntry?: boolean
}

export type PurchaseInvoicePaymentRunContext = {
  /** Opens the dialog of the action (record dialog, or cancel dialog of the shown payment). */
  open: () => void
}

/** "Zahlung erfassen" and "Zahlung stornieren" of a purchase bill: page button and Cmd+K share these. */
export function createPurchaseInvoicePaymentActions(t: TFunction<'finance'>) {
  const record: EntityActionDefinition<PurchaseInvoicePaymentRecord, PurchaseInvoicePaymentRunContext> = {
    id: ENTITY_ACTION_IDS.purchaseInvoiceRecordPayment,
    kind: 'dialog',
    label: t('actions.markAsPaid'),
    isAllowed: (access) => can(access, 'purchase.invoice.pay'),
    isEnabled: (invoice) => invoice.status === 'POSTED' && !invoice.isSettledByCounterEntry,
    run: (_invoice, context) => context.open(),
  }
  const cancel: EntityActionDefinition<PurchaseInvoicePaymentRecord, PurchaseInvoicePaymentRunContext> = {
    id: ENTITY_ACTION_IDS.purchaseInvoiceCancelPayment,
    kind: 'dialog',
    label: t('purchaseBills.payment.cancel'),
    isAllowed: (access) => can(access, 'purchase.invoice.pay'),
    isEnabled: (invoice) => invoice.activePaymentCount > 0,
    run: (_invoice, context) => context.open(),
  }
  return { record, cancel }
}
