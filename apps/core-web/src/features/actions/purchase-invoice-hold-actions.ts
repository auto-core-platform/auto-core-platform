import type { TFunction } from 'i18next'
import { HandCoins, PauseCircle } from 'lucide-react'
import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type PurchaseInvoiceHoldRecord = {
  id: string
  /** A draft or an open posted bill that is not reversed. */
  holdable: boolean
  /** A mark counts today. */
  held: boolean
  /** A mark ran past its last day and nobody decided on it. */
  expired: boolean
  /** Changing an active mark needs the right to remove it. */
  mayRelease: boolean
}

export type PurchaseInvoiceHoldRunContext = { openHold: () => void; openRelease: () => void }

/** "Zahlung zurückhalten" and "Zahlung freigeben" of a supplier bill (AUT-4911): page buttons and Cmd+K share these. */
export function createPurchaseInvoiceHoldActions(t: TFunction<'finance'>) {
  const hold: EntityActionDefinition<PurchaseInvoiceHoldRecord, PurchaseInvoiceHoldRunContext> = {
    id: ENTITY_ACTION_IDS.purchaseInvoiceHold,
    kind: 'dialog',
    label: t('purchaseBills.hold.action'),
    labelFor: (bill) => t(bill.held ? 'purchaseBills.hold.edit' : 'purchaseBills.hold.action'),
    icon: PauseCircle,
    isAllowed: (access) => can(access, 'purchase.invoice.update'),
    isEnabled: (bill) => bill.holdable && (!bill.held || bill.mayRelease),
    run: (_bill, context) => context.openHold(),
  }
  const release: EntityActionDefinition<PurchaseInvoiceHoldRecord, PurchaseInvoiceHoldRunContext> = {
    id: ENTITY_ACTION_IDS.purchaseInvoiceReleaseHold,
    kind: 'dialog',
    label: t('purchaseBills.hold.release'),
    icon: HandCoins,
    isAllowed: (access) => can(access, 'purchase.invoice.pay'),
    isEnabled: (bill) => bill.held || bill.expired,
    run: (_bill, context) => context.openRelease(),
  }
  return { hold, release }
}
