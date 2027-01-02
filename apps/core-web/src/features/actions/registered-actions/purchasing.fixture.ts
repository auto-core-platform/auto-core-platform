import type { TFunction } from 'i18next'

import { ENTITY_ACTION_IDS } from '../entity-action'
import {
  createPurchaseBillApplyPaymentTermAction,
  createPurchaseBillFormActions,
  createPurchaseBillRemoveLineAction,
} from '../page-control-actions'
import {
  createPartCancellationConfirmedAction,
  createPartCancellationDoneAction,
  createPartCancellationDropDraftAction,
  createPartCancellationKeepAction,
  createPartCancellationReassignAction,
  createPartCancellationRefusedAction,
  createPartCancellationLineAction,
  createPartCancellationRequestAction,
  createPartCancellationReturnAction,
} from '../part-cancellation-actions'
import { createPurchaseBillQuickCostActions } from '../purchase-bill-actions'
import { createPurchaseInvoiceCancelActions } from '../purchase-invoice-cancel-actions'
import { createPurchaseInvoiceDocumentActions } from '../purchase-invoice-document-actions'
import { createPurchaseInvoiceDeleteDraftAction } from '../purchase-invoice-delete-actions'
import { createPurchaseInvoiceHoldActions } from '../purchase-invoice-hold-actions'
import { createPurchaseInvoicePaymentActions } from '../purchase-invoice-payment-actions'
import { createPurchaseInvoicePostActions } from '../purchase-invoice-post-actions'
import {
  createPurchaseOrderDetailActions,
  createPurchaseOrderListActions,
  createVendorDetailActions,
  createVendorListActions,
} from '../purchasing-vendor-actions'
import { createSupplierEInvoiceActions, createSupplierEInvoiceDownloadActions } from '../supplier-e-invoice-actions'
import { createOrderSetupActions } from '../order-file-actions'
import { createVendorArticleActions } from '../vendor-article-actions'
import { createVehiclePayableActions } from '../vehicle-payable-actions'
import { createVendorCreditNoteActions } from '../vendor-credit-note-actions'
import {
  createReturnRuleActions,
  createSupplierReturnActions,
  createSupplierReturnLineActions,
  createSupplierReturnListActions,
} from '../supplier-return-actions'

const t = ((key: string) => key) as TFunction<'finance'>

export const registeredPurchasingActions = () => [
  createPartCancellationRequestAction(t),
  createPartCancellationLineAction(t),
  createPartCancellationDropDraftAction(t),
  createPartCancellationKeepAction(t),
  createPartCancellationReturnAction(t),
  createPartCancellationReassignAction(t),
  createPartCancellationConfirmedAction(t),
  createPartCancellationRefusedAction(t),
  createPartCancellationDoneAction(t),
  ...Object.values(createPurchaseBillFormActions(t)),
  ...createPurchaseBillQuickCostActions(t),
  createPurchaseBillRemoveLineAction(t),
  createPurchaseBillApplyPaymentTermAction(t),
  ...Object.values(createPurchaseInvoiceCancelActions(t)),
  createPurchaseInvoiceDeleteDraftAction(t),
  ...Object.values(createPurchaseInvoiceDocumentActions(t)),
  ...Object.values(createPurchaseInvoiceHoldActions(t)),
  ...Object.values(createPurchaseInvoicePaymentActions(t)),
  ...Object.values(createPurchaseInvoicePostActions(t)),
  // The detail page deletes with the same id as the list, so it counts only once.
  ...Object.values(createPurchaseOrderDetailActions(t)).filter((action) => action.id !== ENTITY_ACTION_IDS.purchaseOrderDelete),
  ...Object.values(createPurchaseOrderListActions(t)),
  ...Object.values(createVehiclePayableActions(t)),
  ...Object.values(createVendorCreditNoteActions(t)),
  ...Object.values(createVendorDetailActions(t)),
  ...Object.values(createVendorListActions(t)),
  ...createOrderSetupActions(t),
  ...createVendorArticleActions(t),
  ...Object.values(createSupplierEInvoiceActions(t)),
  ...Object.values(createSupplierEInvoiceDownloadActions(t)),
  ...Object.values(createSupplierReturnActions(t)),
  ...Object.values(createSupplierReturnLineActions(t)),
  ...Object.values(createSupplierReturnListActions(t)),
  ...Object.values(createReturnRuleActions(t)),
]
