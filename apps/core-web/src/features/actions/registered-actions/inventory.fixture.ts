import type { TFunction } from 'i18next'

import { createInventoryBulkActions } from '../inventory-bulk-actions'
import {
  createInventoryCountAddLineAction,
  createInventoryCountCreateAction,
  createInventoryCountDetailActions,
  createInventoryCountDiscardUnsavedAction,
  createInventoryCountFinishAction,
  createInventoryCountLineRecountAction,
  createInventoryCountRecountSelectionActions,
} from '../inventory-count-actions'
import { createInventoryLedgerActions } from '../inventory-ledger-actions'
import { createInventoryValueExportAction } from '../inventory-value-actions'
import {
  createStockTransferClarificationActions,
  createStockTransferCreateAction,
  createStockTransferDetailActions,
  createStockTransferDocumentActions,
  createStockTransferSwitchSiteAction,
} from '../stock-transfer-actions'

const tInventory = ((key: string) => key) as TFunction<'inventory'>
const tInventoryCommon = ((key: string) => key) as TFunction<['inventory', 'common']>

export const registeredInventoryActions = () => [
  ...createInventoryBulkActions(tInventory),
  createInventoryCountAddLineAction(tInventory),
  createInventoryCountCreateAction(tInventory),
  ...createInventoryCountDetailActions(tInventory),
  createInventoryCountDiscardUnsavedAction(tInventory),
  createInventoryCountFinishAction(tInventory),
  createInventoryCountLineRecountAction(tInventory),
  ...Object.values(createInventoryCountRecountSelectionActions(tInventory)),
  ...createInventoryLedgerActions(tInventory),
  createInventoryValueExportAction(tInventory),
  ...createStockTransferClarificationActions(tInventoryCommon),
  createStockTransferCreateAction(tInventory),
  ...createStockTransferDetailActions(tInventoryCommon),
  ...createStockTransferDocumentActions(tInventoryCommon),
  createStockTransferSwitchSiteAction(tInventory, null),
]
