import type { TFunction } from 'i18next'
import { Plus } from 'lucide-react'

import { canManagePurchaseOrders } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type PurchaseBillQuickCostRecord = { hasVendor: boolean }

export type PurchaseBillQuickCostKey = 'freight' | 'packaging' | 'deposit'

export type PurchaseBillQuickCostContext = {
  addQuickCost: (key: PurchaseBillQuickCostKey) => void
}

export const PURCHASE_BILL_QUICK_COST_IDS: Record<PurchaseBillQuickCostKey, string> = {
  freight: ENTITY_ACTION_IDS.purchaseBillQuickCostFreight,
  packaging: ENTITY_ACTION_IDS.purchaseBillQuickCostPackaging,
  deposit: ENTITY_ACTION_IDS.purchaseBillQuickCostDeposit,
}

export function quickCostKeyOf(actionId: string): PurchaseBillQuickCostKey | null {
  const entry = Object.entries(PURCHASE_BILL_QUICK_COST_IDS).find(([, id]) => id === actionId)
  return entry ? (entry[0] as PurchaseBillQuickCostKey) : null
}

/** Common extra costs on a vendor bill, added as free text lines (no stock article). */
export function createPurchaseBillQuickCostActions(t: TFunction<'finance'>) {
  const build = (
    key: PurchaseBillQuickCostKey,
  ): EntityActionDefinition<PurchaseBillQuickCostRecord, PurchaseBillQuickCostContext> => ({
    id: PURCHASE_BILL_QUICK_COST_IDS[key],
    kind: 'run',
    label: t(`purchaseBills.form.quickCost.${key}`),
    icon: Plus,
    isAllowed: canManagePurchaseOrders,
    isEnabled: (record) => record.hasVendor,
    whenUnavailable: 'disable',
    run: (_record, { addQuickCost }) => addQuickCost(key),
  })
  return [build('freight'), build('packaging'), build('deposit')]
}
