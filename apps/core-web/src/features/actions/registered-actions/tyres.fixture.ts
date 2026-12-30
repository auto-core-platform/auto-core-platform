import type { TFunction } from 'i18next'

import { createTyreDisposalActions } from '../tyre-disposal-actions'
import {
  createTyreOutboundAssignAction,
  createTyreOutboundRemoveAction,
  createTyreSendReminderAction,
  createTyreSetBillFeeAction,
  createTyreSetDetailActions,
  createTyreSetTyreMeasurementAction,
  createTyreStorageListActions,
  createTyreStoreAction,
  createTyreSwapAction,
} from '../tyre-set-row-actions'
import {
  createTyrePrepareActions,
  createTyreReceiptActions,
  createWorkshopScanLabelAction,
} from '../workshop-command-actions'

const tInventory = ((key: string) => key) as TFunction<'inventory'>
const tWorkshop = ((key: string) => key) as TFunction<'workshop'>

export const registeredTyresActions = () => [
  ...Object.values(createTyreDisposalActions(tInventory, false)),
  createTyreOutboundAssignAction('Assign'),
  createTyreOutboundRemoveAction('Remove'),
  ...createTyrePrepareActions(tInventory),
  ...createTyreReceiptActions(tInventory),
  createTyreSendReminderAction(tInventory),
  createTyreSetBillFeeAction(tInventory),
  ...createTyreSetDetailActions(tInventory),
  createTyreSetTyreMeasurementAction(tWorkshop),
  ...createTyreStorageListActions(tInventory),
  createTyreStoreAction(tInventory),
  createTyreSwapAction(tInventory),
  createWorkshopScanLabelAction(tInventory),
]
