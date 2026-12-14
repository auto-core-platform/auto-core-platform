import type { components } from '@/api/generated/openapi'
import { formatInvoiceCustomerName } from '@/api/invoice-list'
import type { Invoice } from '@/api/types'
import { getInvoiceOverdueDays } from '@/lib/invoice-overdue'
import { formatCustomerName } from '@/components/vehicles/pickerl-due-columns'

type VehicleRow = components['schemas']['VehicleResponseDto']

/** `GET /api/vehicles/pickerl-due` sends vehicle rows with nested `customer` and `pickerl_due`; the source reads flat fields. */
function flattenPickerlDueRow(row: unknown): unknown {
  if (!row || typeof row !== 'object') return row
  const vehicle = row as VehicleRow
  return {
    ...vehicle,
    vehicle: `${vehicle.make ?? ''} ${vehicle.model ?? ''}`.trim(),
    customer: formatCustomerName(vehicle.customer),
    status: vehicle.pickerl_due?.status || 'UNKNOWN',
  }
}

/**
 * `GET /api/sales/invoices` sends the stored status; "open" and "overdue" are derived like the list does. The widget
 * filters `filter_status` on `status_tokens` (stored status plus derived ones), so a link to the list keeps its filter.
 */
function flattenInvoiceRow(row: unknown): unknown {
  if (!row || typeof row !== 'object') return row
  const invoice = row as Invoice
  const open = ['FINALIZED', 'ISSUED'].includes(invoice.status) && Number(invoice.outstanding_amount) > 0
  const tokens = [invoice.status, ...(open ? ['OPEN'] : []), ...(getInvoiceOverdueDays(invoice) > 0 ? ['OVERDUE'] : [])]
  return {
    ...invoice,
    customer_name: invoice.customer ? formatInvoiceCustomerName(invoice) : '',
    status_tokens: tokens.join(' '),
  }
}

/** Maps the rows of sources whose API shape differs from the fields the widget source reads. */
export function normalizeWidgetRows(sourceKey: string, rows: unknown[]): unknown[] {
  if (sourceKey === 'pickerl-due') return rows.map(flattenPickerlDueRow)
  if (sourceKey === 'invoices') return rows.map(flattenInvoiceRow)
  return rows
}
