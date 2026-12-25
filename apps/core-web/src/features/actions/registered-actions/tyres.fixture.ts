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
  createTyreSetBillFeeAction(tInventory, '2026-W'),
  ...createTyreSetDetailActions(tInventory),
  createTyreSetTyreMeasurementAction(tWorkshop),
  ...createTyreStorageListActions(tInventory),
  createTyreSwapAction(tInventory),
  createWorkshopScanLabelAction(tInventory),
]
