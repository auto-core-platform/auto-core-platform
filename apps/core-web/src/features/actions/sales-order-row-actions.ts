import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import { FileText, Trash2 } from 'lucide-react'

import type { SalesOrder } from '@/api/types'
import { handOffInvoiceDraft } from '@/pages/sales/useInvoicePendingCreate'
import { canDeleteSalesOrder, canOpenBackOfficeDetail, isSalesOrderDraftDeletable } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type SalesOrderRowActionRecord = SalesOrder

export type SalesOrderRowActionContext = {
  navigate: NavigateFunction
  onDelete: (orderId: string) => void | Promise<void>
  t: TFunction<'sales'>
  onCreateInvoice?: (order: SalesOrder) => void
}

export function createSalesOrderInvoiceAction(
  t: TFunction<'sales'>,
): EntityActionDefinition<SalesOrderRowActionRecord, Pick<SalesOrderRowActionContext, 'navigate' | 'onCreateInvoice'>> {
  return {
    id: ENTITY_ACTION_IDS.salesOrderCreateInvoice,
    kind: 'run',
    label: t('orders.detail.createInvoice'),
    icon: FileText,
    shortcutKey: 'i',
    isAllowedForRole: canOpenBackOfficeDetail,
    isEnabled: (order) => order.status !== 'INVOICED',
    confirm: (order) => ({
      title: t('orders.detail.createInvoiceTitle'),
      description: order.status === 'DRAFT'
        ? t('orders.detail.createInvoiceDraftConfirm')
        : t('orders.detail.createInvoiceLinkedConfirm'),
      confirmLabel: t('orders.detail.createInvoice'),
      cancelLabel: t('shared.cancel'),
    }),
    run: (order, { onCreateInvoice, navigate }) => {
      if (onCreateInvoice) onCreateInvoice(order)
      else handOffInvoiceDraft(order, navigate)
    },
  }
}

export function createSalesOrderRowActions(
  t: TFunction<'sales'>,
): EntityActionDefinition<SalesOrderRowActionRecord, SalesOrderRowActionContext>[] {
  return [
    createSalesOrderInvoiceAction(t),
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
      isAllowedForRole: canDeleteSalesOrder,
      isEnabled: isSalesOrderDraftDeletable,
      run: (order, { onDelete }) => {
        void onDelete(order.id)
      },
    },
  ]
}
