import type { TFunction } from 'i18next'
import { Printer } from 'lucide-react'
import { toast } from 'sonner'

import { can } from '@/access/access'
import { downloadSalesOrderDocument, type SalesOrderDocumentKind } from '@/api/sales-order-documents'
import type { SalesOrder } from '@/api/types'
import { triggerBlobDownload } from '@/lib/download'
import { getErrorMessage } from '@/lib/error-utils'
import { isSalesQuoteStatus } from '@/lib/sales-quote-status'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type SalesOrderPrintActionDefinition = EntityActionDefinition<SalesOrder, unknown>

const hasGoods = (order: SalesOrder) => order.items.some((item) => !item.is_labor)

/** Which documents the order can print now; the server enforces the same rules. */
const PRINTABLE: Record<SalesOrderDocumentKind, (order: SalesOrder) => boolean> = {
  // Picking is closed once any invoice exists, a draft included.
  'pick-list': (order) =>
    order.status !== 'CANCELLED' && order.status !== 'INVOICED' && order.invoice == null && hasGoods(order),
  'delivery-note': (order) => order.status !== 'CANCELLED' && hasGoods(order),
  'order-confirmation': (order) => order.status !== 'CANCELLED' && order.items.length > 0,
}

/** After the handover only its numbered delivery note is printed, whatever happens to the order later (AUT-4530). */
const isPrintable = (order: SalesOrder, kind: SalesOrderDocumentKind) =>
  order.delivery ? kind === 'delivery-note' : !isSalesQuoteStatus(order.status) && PRINTABLE[kind](order)

async function printDocument(order: SalesOrder, kind: SalesOrderDocumentKind, errorFallback: string) {
  try {
    const blob = await downloadSalesOrderDocument(order.id, kind)
    triggerBlobDownload(blob, `${kind}-${order.delivery?.delivery_number ?? order.order_number}.pdf`)
  } catch (error) {
    toast.error(getErrorMessage(error, errorFallback))
  }
}

/** Pick list, delivery note and order confirmation (AUT-3371): the print menu and Cmd+K. */
export function createSalesOrderPrintActions(t: TFunction<'sales'>): SalesOrderPrintActionDefinition[] {
  const action = (id: string, kind: SalesOrderDocumentKind, label: string): SalesOrderPrintActionDefinition => ({
    id,
    kind: 'run',
    label,
    icon: Printer,
    isAllowed: (access) => can(access, 'sales.order.read'),
    isEnabled: (order) => isPrintable(order, kind),
    whenUnavailable: () => 'hide',
    run: (order) => printDocument(order, kind, t('orders.detail.print.failed')),
  })
  return [
    action(ENTITY_ACTION_IDS.salesOrderPrintPickList, 'pick-list', t('orders.detail.print.pickList')),
    action(ENTITY_ACTION_IDS.salesOrderPrintDeliveryNote, 'delivery-note', t('orders.detail.print.deliveryNote')),
    action(
      ENTITY_ACTION_IDS.salesOrderPrintOrderConfirmation,
      'order-confirmation',
      t('orders.detail.print.orderConfirmation'),
    ),
  ]
}
