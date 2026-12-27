import type { TFunction } from 'i18next'

import { canEditInventoryItems } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type InventoryLedgerActionRecord = { id: string }
export type InventoryLedgerActionContext = { run: () => void }

export function createInventoryLedgerActions(
  t: TFunction<'inventory'>,
): EntityActionDefinition<InventoryLedgerActionRecord, InventoryLedgerActionContext>[] {
  return [
    {
      id: ENTITY_ACTION_IDS.inventoryItemReceive,
      kind: 'dialog',
      label: t('actions.receive'),
      isAllowed: canEditInventoryItems,
      isEnabled: () => true,
      run: (_record, { run }) => run(),
    },
    {
      id: ENTITY_ACTION_IDS.inventoryItemAdjust,
      kind: 'dialog',
      label: t('actions.adjust'),
      isAllowed: canEditInventoryItems,
      isEnabled: () => true,
      run: (_record, { run }) => run(),
    },
    {
      id: ENTITY_ACTION_IDS.inventoryItemEdit,
      kind: 'dialog',
      label: t('actions.edit'),
      isAllowed: canEditInventoryItems,
      isEnabled: () => true,
      run: (_record, { run }) => run(),
    },
    {
      id: ENTITY_ACTION_IDS.inventoryItemDeactivate,
      kind: 'dialog',
      label: t('lifecycle.deactivate'),
      isAllowed: canEditInventoryItems,
      isEnabled: () => true,
      run: (_record, { run }) => run(),
    },
    {
      id: ENTITY_ACTION_IDS.inventoryItemReactivate,
      kind: 'dialog',
      label: t('lifecycle.reactivate'),
      isAllowed: canEditInventoryItems,
      isEnabled: () => true,
      run: (_record, { run }) => run(),
    },
    {
      id: ENTITY_ACTION_IDS.inventoryItemDelete,
      kind: 'dialog',
      label: t('lifecycle.delete'),
      isAllowed: canEditInventoryItems,
      isEnabled: () => true,
      run: (_record, { run }) => run(),
    },
    {
      id: ENTITY_ACTION_IDS.inventoryItemPrintLabel,
      kind: 'dialog',
      label: t('labels.print'),
      // Printing changes nothing; everyone who can open the article may label it.
      isAllowed: () => true,
      isEnabled: () => true,
      run: (_record, { run }) => run(),
    },
    {
      id: ENTITY_ACTION_IDS.inventoryTransactionReverse,
      kind: 'dialog',
      label: t('ledger.reverseAction'),
      isAllowed: canEditInventoryItems,
      isEnabled: () => true,
      run: (_record, { run }) => run(),
    },
  ]
}
