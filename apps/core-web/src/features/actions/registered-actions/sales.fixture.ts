import type { TFunction } from 'i18next'

import {
  createInvoiceListActions,
  invoiceCollectiveIssueAction,
  invoiceDetailActions,
  invoiceDiscardDraftAction,
  invoiceFinalizeAction,
  invoicePrintAction,
  invoiceSendAction,
  invoiceOpenWorkshopOrderAction,
} from '../invoice-actions'
import { createSalesOrderBillToAction } from '../bill-to-actions'
import { createDownPaymentRequestAction } from '../down-payment-actions'
import { createInvoiceBacklogCreateAction, createInvoiceBacklogRetryAction } from '../invoice-backlog-actions'
import {
  createCounterPartCancelSupplierOrderAction,
  createCounterPartKeepStockAction,
  createCounterPartOrderAction,
  createCounterPartPickupEmailAction,
  createCounterPartPrintLabelsAction,
  createCounterPartReturnAction,
} from '../counter-part-actions'
import {
  createSalesOrderDiscountAllAction,
  createSalesOrderFinishAction,
  createSalesOrderRemoveLineAction,
  createSalesOrderChangeCustomerAction,
  createSalesOrderRetrySaveAction,
  createSalesOrderSaveOwnChangesAction,
} from '../page-control-actions'
import {
  createSalesOrderCheckoutAction,
  createSalesOrderDeliveryReturnAction,
  createSalesOrderHandOverAction,
  createSalesOrderLinePickAction,
  createSalesOrderLineReleasePicksAction,
  createSalesOrderReturnAction,
  createSalesOrderRowActions,
} from '../sales-order-row-actions'
import { createSalesQuoteActions } from '../sales-quote-actions'
import { createSalesOrderPrintActions } from '../sales-order-print-actions'

const t = ((key: string) => key) as TFunction<'sales'>

export const registeredSalesActions = () => [
  createCounterPartCancelSupplierOrderAction(t),
  createCounterPartKeepStockAction(t),
  createDownPaymentRequestAction(t),
  createCounterPartOrderAction(t),
  createCounterPartPickupEmailAction(t),
  createCounterPartPrintLabelsAction(t),
  createCounterPartReturnAction(t),
  createInvoiceBacklogCreateAction(t, 'sales'),
  createInvoiceBacklogCreateAction(t, 'workshop'),
  createInvoiceBacklogRetryAction(t),
  ...Object.values(createInvoiceListActions(t)),
  createSalesOrderBillToAction(t),
  createSalesOrderCheckoutAction(t),
  createSalesOrderDeliveryReturnAction(t),
  createSalesOrderFinishAction(t),
  createSalesOrderHandOverAction(t),
  createSalesOrderLinePickAction(t),
  createSalesOrderLineReleasePicksAction(t),
  createSalesOrderReturnAction(t),
  createSalesOrderRemoveLineAction(t),
  createSalesOrderChangeCustomerAction(t),
  createSalesOrderRetrySaveAction(t),
  createSalesOrderDiscountAllAction(t),
  ...createSalesOrderRowActions(t),
  ...createSalesQuoteActions(t),
  ...createSalesOrderPrintActions(t),
  createSalesOrderSaveOwnChangesAction(t),
  ...Object.values(invoiceDetailActions(t)),
  invoiceDiscardDraftAction(t),
  invoiceFinalizeAction(t),
  invoiceCollectiveIssueAction(t),
  invoiceSendAction(t, false),
  invoicePrintAction(t),
  invoiceOpenWorkshopOrderAction(t),
]
