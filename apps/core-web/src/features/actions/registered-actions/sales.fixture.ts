import type { TFunction } from 'i18next'

import {
  createInvoiceListActions,
  invoiceDetailActions,
  invoiceDiscardDraftAction,
  invoiceFinalizeAction,
  invoiceOpenWorkshopOrderAction,
} from '../invoice-actions'
import { createInvoiceBacklogCreateAction, createInvoiceBacklogRetryAction } from '../invoice-backlog-actions'
import {
  createSalesOrderFinishAction,
  createSalesOrderRemoveLineAction,
  createSalesOrderRetrySaveAction,
  createSalesOrderSaveOwnChangesAction,
} from '../page-control-actions'
import {
  createSalesOrderLineReleasePicksAction,
  createSalesOrderRowActions,
} from '../sales-order-row-actions'

const t = ((key: string) => key) as TFunction<'sales'>

export const registeredSalesActions = () => [
  createInvoiceBacklogCreateAction(t, 'sales'),
  createInvoiceBacklogCreateAction(t, 'workshop'),
  createInvoiceBacklogRetryAction(t),
  ...Object.values(createInvoiceListActions(t)),
  createSalesOrderFinishAction(t),
  createSalesOrderLineReleasePicksAction(t),
  createSalesOrderRemoveLineAction(t),
  createSalesOrderRetrySaveAction(t),
  ...createSalesOrderRowActions(t),
  createSalesOrderSaveOwnChangesAction(t),
  ...Object.values(invoiceDetailActions(t)),
  invoiceDiscardDraftAction(t),
  invoiceFinalizeAction(t),
  invoiceOpenWorkshopOrderAction(t),
]
