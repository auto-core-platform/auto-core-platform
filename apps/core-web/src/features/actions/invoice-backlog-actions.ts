import type { TFunction } from 'i18next'
import { FileText, RotateCcw } from 'lucide-react'

import { can } from '@/access/access'
import type { BillableOrder } from '@/api/invoice-backlog'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type InvoiceBacklogKind = 'sales' | 'workshop'
export type InvoiceBacklogRecord = BillableOrder & { kind: InvoiceBacklogKind }
export type InvoiceBacklogRunContext = { onCreate: (row: InvoiceBacklogRecord) => void }

/** "Rechnung erstellen" on an "Abzurechnen" row; gated like the order's own create-invoice endpoint (AUT-1594). */
export function createInvoiceBacklogCreateAction(
  t: TFunction<'sales'>,
  kind: InvoiceBacklogKind,
): EntityActionDefinition<InvoiceBacklogRecord, InvoiceBacklogRunContext> {
  return {
    id: kind === 'sales' ? ENTITY_ACTION_IDS.invoiceBacklogCreateSales : ENTITY_ACTION_IDS.invoiceBacklogCreateWorkshop,
    kind: 'run',
    label: t('invoices.list.backlog.createInvoice'),
    icon: FileText,
    isAllowed: (access) => can(access, kind === 'sales' ? 'sales.order.invoice' : 'workshop.order.invoice'),
    isEnabled: () => true,
    run: (row, { onCreate }) => onCreate(row),
  }
}

/** Reloads the backlog after a load error; open to everyone who can see the invoice list. */
export function createInvoiceBacklogRetryAction(
  t: TFunction<'sales'>,
): EntityActionDefinition<undefined, { onRetry: () => void }> {
  return {
    id: ENTITY_ACTION_IDS.invoiceBacklogRetry,
    kind: 'run',
    label: t('invoices.list.backlog.retry'),
    icon: RotateCcw,
    isAllowed: (access) => can(access, 'invoice.read'),
    isEnabled: () => true,
    run: (_record, { onRetry }) => onRetry(),
  }
}
