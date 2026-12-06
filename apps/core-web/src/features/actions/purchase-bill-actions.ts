import type { TFunction } from 'i18next'
import { Plus } from 'lucide-react'

import { canManagePurchaseOrders } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type PurchaseBillQuickCostRecord = { hasVendor: boolean }

export type PurchaseBillQuickCostContext = {
  addFreeTextLine: (description: string) => void
}

type QuickCostKey = 'freight' | 'packaging' | 'deposit'

/** Common extra costs on a vendor bill, added as free text lines (no stock article). */
export function createPurchaseBillQuickCostActions(t: TFunction<'finance'>) {
  const build = (
    id: string,
    key: QuickCostKey,
  ): EntityActionDefinition<PurchaseBillQuickCostRecord, PurchaseBillQuickCostContext> => ({
    id,
    kind: 'run',
    label: t(`purchaseBills.form.quickCost.${key}`),
    icon: Plus,
    isAllowed: canManagePurchaseOrders,
    isEnabled: (record) => record.hasVendor,
    whenUnavailable: 'disable',
    run: (_record, { addFreeTextLine }) => addFreeTextLine(t(`purchaseBills.form.quickCost.${key}`)),
  })
  return [
    build(ENTITY_ACTION_IDS.purchaseBillQuickCostFreight, 'freight'),
    build(ENTITY_ACTION_IDS.purchaseBillQuickCostPackaging, 'packaging'),
    build(ENTITY_ACTION_IDS.purchaseBillQuickCostDeposit, 'deposit'),
  ]
}
