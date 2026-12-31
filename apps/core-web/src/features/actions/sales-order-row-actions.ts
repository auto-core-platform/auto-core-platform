import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import { ArrowRight, Ban, Banknote, FileText, PackageCheck, RotateCcw, Trash2, Truck, Undo2 } from 'lucide-react'

import { can } from '@/access/access'
import type { Invoice, SalesOrder } from '@/api/types'
import type { InvoiceCreditContextResponseDto } from '@/api/useCreditNotes'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { openInvoiceLabelKey, salesOrderInvoiceHref } from '@/pages/sales-orders/sales-order-invoice-link'
import { isSalesQuoteStatus } from '@/lib/sales-quote-status'
import { saveOfUnsavedOrder } from '@/pages/sales-orders/sales-order-edit-flush'
import { storedPriceWarning } from '@/pages/sales-orders/sales-order-price-warning'
import { handOffInvoiceDraft } from '@/pages/sales/useInvoicePendingCreate'
import {
  canDeleteSalesOrder,
  canInvoiceSalesOrder,
  canUpdateSalesOrder,
  hasSalesOrderOpenPicks,
  hasSalesOrderPicks,
  isSalesLinePickable,
  isSalesOrderCancellable,
  isSalesOrderDraftDeletable,
} from './action-role-predicates'
import { canCreateInvoiceCreditNote } from './invoice-actions'
import { ENTITY_ACTION_IDS, executeEntityAction, type EntityActionDefinition } from './entity-action'
import { buildActionDialogHref } from './use-action-dialog-param'

export type SalesOrderRowActionRecord = SalesOrder

export type SalesOrderRowActionContext = {
  navigate: NavigateFunction
  onDelete: (orderId: string) => void | Promise<void>
  t: TFunction<'sales'>
  onCreateInvoice?: (order: SalesOrder) => void
  onReleasePicks?: (orderId: string) => void | Promise<void>
  onPick?: (orderId: string) => void | Promise<void>
  onCreatePartialInvoice?: (order: SalesOrder) => void
  onAdvanceStatus?: (orderId: string, status: SalesOrder['status']) => void | Promise<void>
  /** Opens the cancel dialog; without it the detail page opens it from the link. */
  onCancel?: (order: SalesOrder) => void
}

/** Manual steps of the order workflow; INVOICED is reached through the invoice, not here. */
const SALES_ORDER_ADVANCE: Partial<Record<SalesOrder['status'], { next: SalesOrder['status'] }>> = {
  DRAFT: { next: 'CONFIRMED' },
  CONFIRMED: { next: 'IN_PROGRESS' },
  IN_PROGRESS: { next: 'COMPLETED' },
}

function advanceLabel(t: TFunction<'sales'>, status: SalesOrder['status']): string {
  if (status === 'CONFIRMED') return t('orders.detail.advance.start')
  if (status === 'IN_PROGRESS') return t('orders.detail.advance.complete')
  return t('orders.detail.advance.confirm')
}

/** One button for the next allowed status; no way back, no skipping steps. */
export function createSalesOrderAdvanceStatusAction(
  t: TFunction<'sales'>,
): EntityActionDefinition<SalesOrderRowActionRecord, Pick<SalesOrderRowActionContext, 'onAdvanceStatus'>> {
  return {
    id: ENTITY_ACTION_IDS.salesOrderAdvanceStatus,
    kind: 'run',
    label: t('orders.detail.advance.confirm'),
    labelFor: (order) => advanceLabel(t, order.status),
    icon: ArrowRight,
    isAllowed: canUpdateSalesOrder,
    isEnabled: (order) => SALES_ORDER_ADVANCE[order.status] !== undefined,
    run: (order, { onAdvanceStatus }) => {
      const step = SALES_ORDER_ADVANCE[order.status]
      if (step) void onAdvanceStatus?.(order.id, step.next)
    },
  }
}

/** An order without items and without an invoice draft cannot be invoiced (AUT-1630). */
export function isSalesOrderInvoiceBlockedByNoItems(order: SalesOrderRowActionRecord): boolean {
  return !isSalesOrderClosed(order) && order.invoice == null && order.items.length === 0
}

/** Invoiced, delivered and cancelled orders take no further step; a quote is no order yet. */
function isSalesOrderClosed(order: SalesOrderRowActionRecord): boolean {
  return ['INVOICED', 'DELIVERED', 'CANCELLED'].includes(order.status) || isSalesQuoteStatus(order.status)
}

/** The question before an invoice; lines with a price warning are named in it (AUT-3378). */
function withPriceWarnings(t: TFunction<'sales'>, order: SalesOrderRowActionRecord, question: string): string {
  const lines = order.items.flatMap((item) => {
    const warning = storedPriceWarning(item)
    return warning ? [`• ${item.description}: ${t(`orders.priceWarning.${warning}`)}`] : []
  })
  return lines.length === 0 ? question : [question, '', t('orders.priceWarning.check'), ...lines].join('\n')
}

/** Unsaved editor input (Cmd+K): saves it, then runs the action again on the saved order, which asks from it. */
function saveThenRunAgain<TContext>(
  action: EntityActionDefinition<SalesOrderRowActionRecord, TContext>,
  save: () => Promise<SalesOrderRowActionRecord | null>,
  context: TContext,
): Promise<void> {
  return save().then((saved) => {
    if (saved) executeEntityAction(action, saved, context)
  })
}

export function createSalesOrderInvoiceAction(
  t: TFunction<'sales'>,
): EntityActionDefinition<SalesOrderRowActionRecord, Pick<SalesOrderRowActionContext, 'navigate' | 'onCreateInvoice'>> {
  const action: EntityActionDefinition<
    SalesOrderRowActionRecord,
    Pick<SalesOrderRowActionContext, 'navigate' | 'onCreateInvoice'>
  > = {
    id: ENTITY_ACTION_IDS.salesOrderCreateInvoice,
    kind: 'run',
    label: t('orders.detail.createInvoice'),
    labelFor: (order) => (order.invoice ? t(openInvoiceLabelKey(order.invoice)) : t('orders.detail.createInvoice')),
    icon: FileText,
    shortcutKey: 'i',
    isAllowed: canInvoiceSalesOrder,
    isEnabled: (order) => !isSalesOrderClosed(order) && !isSalesOrderInvoiceBlockedByNoItems(order),
    whenUnavailable: (order) => (isSalesOrderClosed(order) ? 'hide' : 'disable'),
    // Unsaved editor input (Cmd+K): no question yet, `run` saves first and then asks from the saved order.
    confirm: (order) => order.invoice || saveOfUnsavedOrder(order.id) ? null : ({
      title: t('orders.detail.createInvoiceTitle'),
      description: withPriceWarnings(
        t,
        order,
        order.status === 'DRAFT'
          ? t('orders.detail.createInvoiceDraftConfirm')
          : t('orders.detail.createInvoiceLinkedConfirm'),
      ),
      confirmLabel: t('orders.detail.createInvoice'),
      cancelLabel: t('shared.cancel'),
    }),
    run: (order, context) => {
      const { onCreateInvoice, navigate } = context
      if (order.invoice) return navigate(salesOrderInvoiceHref(order.invoice))
      const save = saveOfUnsavedOrder(order.id)
      if (save) return saveThenRunAgain(action, save, context)
      if (onCreateInvoice) onCreateInvoice(order)
      else handOffInvoiceDraft(order, navigate)
    },
  }
  return action
}

/** AUT-4731: invoice and payment in one dialog; offered by the page, which knows the amount. */
export function createSalesOrderCheckoutAction(
  t: TFunction<'sales'>,
): EntityActionDefinition<{ id: string }, { run: () => void }> {
  return {
    id: ENTITY_ACTION_IDS.salesOrderCheckout,
    kind: 'dialog',
    label: t('orders.detail.checkout.action'),
    icon: Banknote,
    isAllowed: canInvoiceSalesOrder,
    isEnabled: () => true,
    run: (_order, { run }) => run(),
  }
}

/** AUT-4530: hands the goods over with a delivery note; the invoice follows monthly. The server says when it is offered. */
export function createSalesOrderHandOverAction(
  t: TFunction<'sales'>,
): EntityActionDefinition<SalesOrderRowActionRecord, { run: () => void }> {
  return {
    id: ENTITY_ACTION_IDS.salesOrderHandOver,
    kind: 'dialog',
    label: t('orders.detail.handOver.action'),
    icon: Truck,
    isAllowed: canInvoiceSalesOrder,
    isEnabled: (order) => order.handover_offered === true,
    run: (_order, { run }) => run(),
  }
}

/** AUT-4534: takes goods of a delivery back before the invoice. After the invoice it is a credit note, see `createSalesOrderReturnAction`. */
export function createSalesOrderDeliveryReturnAction(
  t: TFunction<'sales'>,
): EntityActionDefinition<SalesOrderRowActionRecord, { run: () => void }> {
  return {
    id: ENTITY_ACTION_IDS.salesOrderReturnDelivery,
    kind: 'dialog',
    label: t('orders.detail.deliveryReturn.action'),
    icon: Undo2,
    isAllowed: canInvoiceSalesOrder,
    isEnabled: (order) => order.delivery?.return_offered === true,
    run: (_order, { run }) => run(),
  }
}

/** Bills what is in stock; the rest moves to a linked follow-up order (AUT-3373). */
export function createSalesOrderPartialInvoiceAction(
  t: TFunction<'sales'>,
): EntityActionDefinition<SalesOrderRowActionRecord, Pick<SalesOrderRowActionContext, 'navigate' | 'onCreatePartialInvoice'>> {
  const action: EntityActionDefinition<
    SalesOrderRowActionRecord,
    Pick<SalesOrderRowActionContext, 'navigate' | 'onCreatePartialInvoice'>
  > = {
    id: ENTITY_ACTION_IDS.salesOrderCreatePartialInvoice,
    kind: 'run',
    label: t('orders.detail.partial.action'),
    icon: PackageCheck,
    isAllowed: canInvoiceSalesOrder,
    isEnabled: (order) =>
      !isSalesOrderClosed(order) && !order.invoice && order.items.some((item) => Boolean(item.catalog_item_id)),
    confirm: (order) => saveOfUnsavedOrder(order.id) ? null : ({
      title: t('orders.detail.partial.title'),
      description: withPriceWarnings(t, order, t('orders.detail.partial.confirm')),
      confirmLabel: t('orders.detail.createInvoice'),
      cancelLabel: t('shared.cancel'),
    }),
    run: (order, context) => {
      const { onCreatePartialInvoice, navigate } = context
      const save = saveOfUnsavedOrder(order.id)
      if (save) return saveThenRunAgain(action, save, context)
      if (onCreatePartialInvoice) onCreatePartialInvoice(order)
      else handOffInvoiceDraft(order, navigate, true)
    },
  }
  return action
}

export function createSalesOrderReleasePicksAction(
  t: TFunction<'sales'>,
): EntityActionDefinition<SalesOrderRowActionRecord, Pick<SalesOrderRowActionContext, 'onReleasePicks'>> {
  return {
    id: ENTITY_ACTION_IDS.salesOrderReleasePicks,
    kind: 'run',
    label: t('orders.detail.releasePicks'),
    icon: RotateCcw,
    isAllowed: canUpdateSalesOrder,
    isEnabled: hasSalesOrderPicks,
    confirm: {
      title: t('orders.detail.releasePicksTitle'),
      description: t('orders.detail.releasePicksConfirm'),
      confirmLabel: t('orders.detail.releasePicks'),
      cancelLabel: t('shared.cancel'),
    },
    run: (order, { onReleasePicks }) => {
      void onReleasePicks?.(order.id)
    },
  }
}

/** "Alles bereitgelegt": every article line up to its ordered quantity, without a scanner. */
export function createSalesOrderPickAction(
  t: TFunction<'sales'>,
): EntityActionDefinition<SalesOrderRowActionRecord, Pick<SalesOrderRowActionContext, 'onPick'>> {
  return {
    id: ENTITY_ACTION_IDS.salesOrderPick,
    kind: 'run',
    label: t('orders.detail.pickAll'),
    icon: PackageCheck,
    isAllowed: canUpdateSalesOrder,
    isEnabled: hasSalesOrderOpenPicks,
    run: (order, { onPick }) => {
      void onPick?.(order.id)
    },
  }
}

/** "Bereitgelegt" for one order line (the record is the line). */
export function createSalesOrderLinePickAction(
  t: TFunction<'sales'>,
): EntityActionDefinition<SalesOrder['items'][number], { onPickLine: (itemId: string) => void | Promise<void> }> {
  return {
    id: ENTITY_ACTION_IDS.salesOrderLinePick,
    kind: 'run',
    label: t('orders.detail.pickLine'),
    icon: PackageCheck,
    isAllowed: canUpdateSalesOrder,
    isEnabled: isSalesLinePickable,
    run: (item, { onPickLine }) => {
      void onPickLine(item.id)
    },
  }
}

/** Ends an order without an invoice; the dialog asks for the reason (AUT-3360). */
export function createSalesOrderCancelAction(
  t: TFunction<'sales'>,
): EntityActionDefinition<SalesOrderRowActionRecord, Pick<SalesOrderRowActionContext, 'navigate' | 'onCancel'>> {
  return {
    id: ENTITY_ACTION_IDS.salesOrderCancel,
    kind: 'dialog',
    label: t('orders.detail.cancel.action'),
    icon: Ban,
    isAllowed: canUpdateSalesOrder,
    isEnabled: isSalesOrderCancellable,
    run: (order, { onCancel, navigate }) => {
      if (onCancel) onCancel(order)
      else navigate(buildActionDialogHref(`${APP_ROUTE_PATHS.salesOrders}/${order.id}`, ENTITY_ACTION_IDS.salesOrderCancel))
    },
  }
}

/** The order's invoice as far as a return needs it; `coverageStatus` is unknown until the credit notes loaded. */
export type SalesOrderReturnRecord = {
  id: string
  invoice?: Invoice
  coverageStatus?: InvoiceCreditContextResponseDto['coverageStatus']
}

/** AUT-3380: a return is a credit note, so it opens the credit-note dialog on the order's invoice. */
export function createSalesOrderReturnAction(
  t: TFunction<'sales'>,
): EntityActionDefinition<SalesOrderReturnRecord, Pick<SalesOrderRowActionContext, 'navigate'>> {
  return {
    id: ENTITY_ACTION_IDS.salesOrderReturn,
    kind: 'navigate',
    label: t('orders.detail.return'),
    icon: Undo2,
    isAllowed: (access) => can(access, 'credit_note.create'),
    isEnabled: ({ invoice, coverageStatus }) =>
      invoice !== undefined && coverageStatus !== undefined && canCreateInvoiceCreditNote({ ...invoice, coverageStatus }),
    run: ({ invoice }, { navigate }) => {
      if (!invoice) return
      navigate(buildActionDialogHref(salesOrderInvoiceHref(invoice), ENTITY_ACTION_IDS.invoiceCreateCreditNote))
    },
  }
}

/** Resets the picking of one order line (the record is the line). */
export function createSalesOrderLineReleasePicksAction(
  t: TFunction<'sales'>,
): EntityActionDefinition<SalesOrder['items'][number], { onReleaseLine: (itemId: string) => void | Promise<void> }> {
  return {
    id: ENTITY_ACTION_IDS.salesOrderLineReleasePicks,
    kind: 'run',
    label: t('orders.detail.releaseLinePicks'),
    icon: RotateCcw,
    isAllowed: canUpdateSalesOrder,
    isEnabled: (item) => Number(item.picked_quantity ?? 0) > 0,
    confirm: {
      title: t('orders.detail.releasePicksTitle'),
      description: t('orders.detail.releasePicksConfirm'),
      confirmLabel: t('orders.detail.releasePicks'),
      cancelLabel: t('shared.cancel'),
    },
    run: (item, { onReleaseLine }) => {
      void onReleaseLine(item.id)
    },
  }
}

export function createSalesOrderRowActions(
  t: TFunction<'sales'>,
): EntityActionDefinition<SalesOrderRowActionRecord, SalesOrderRowActionContext>[] {
  return [
    createSalesOrderAdvanceStatusAction(t),
    createSalesOrderInvoiceAction(t),
    createSalesOrderPickAction(t),
    createSalesOrderPartialInvoiceAction(t),
    createSalesOrderReleasePicksAction(t),
    createSalesOrderCancelAction(t),
    {
      id: ENTITY_ACTION_IDS.salesOrderDelete,
      kind: 'run',
      label: t('shared.delete'),
      icon: Trash2,
      destructive: true,
      confirm: {
        title: t('orders.list.deleteConfirmTitle'),
        description: t('orders.list.deleteConfirm'),
        confirmLabel: t('shared.delete'),
      },
      isAllowed: canDeleteSalesOrder,
      isEnabled: isSalesOrderDraftDeletable,
      run: (order, { onDelete }) => {
        void onDelete(order.id)
      },
    },
  ]
}
