import type { TFunction } from 'i18next'
import type { VehicleStockMarginReportRow } from '@/api/vehicle-stock'

/** AUT-3607: "Gutschrift CN-… zu RE-…" for a credit note minus row, undefined for a sale row. */
export function creditRowLabel(row: VehicleStockMarginReportRow, t: TFunction<'vehicleStock'>): string | undefined {
  const emDash = t('shared.emDash')
  if (row.supplier_bill_correction) return t('reports.supplierBillRow', { invoice: row.invoice_number ?? emDash })
  if (row.late_cost) return t('reports.lateCostRow', { invoice: row.invoice_number ?? emDash })
  if (!row.credit_note_id) return undefined
  return t(row.credit_note_reversal ? 'reports.creditReversalRow' : 'reports.creditNoteRow', { credit: row.credit_note_number ?? emDash, invoice: row.invoice_number ?? emDash })
}

/** Where a tap on the row goes: the credit note for a minus row, else the sale. */
export function marginRowPath(row: VehicleStockMarginReportRow): string {
  return row.credit_note_id ? `/finance/credit-notes/${row.credit_note_id}` : `/vehicle-stock/sales/${row.id}`
}
