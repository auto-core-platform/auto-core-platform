import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'

/** Statuses of the bill status quick filter; any other `filter_status` value is ignored. */
export const PURCHASE_INVOICE_STATUS_FILTERS = ['DRAFT', 'POSTED', 'PAID'] as const

type FilterSource = Pick<DataTableQueryParams, 'filters'>

export function purchaseInvoiceStatusFilter(query: FilterSource) {
  const value = query.filters.find((filter) => filter.field === 'status')?.value
  return PURCHASE_INVOICE_STATUS_FILTERS.find((status) => status === value)
}

/** Vendor of the vendor filter (`filter_vendorId`); an empty value means every vendor. */
export function purchaseInvoiceVendorFilter(query: FilterSource): string | undefined {
  return query.filters.find((filter) => filter.field === 'vendorId')?.value.trim() || undefined
}

export const PURCHASE_INVOICE_DUE_FILTERS = ['pay_week', 'overdue', 'due_soon', 'skonto'] as const
export type PurchaseInvoiceDueFilter = (typeof PURCHASE_INVOICE_DUE_FILTERS)[number]

/** Due filter (`filter_due`): posted bills that are overdue, due within 7 days, whose Skonto ends within 7 days, or any of these (`pay_week`); any other value is ignored. */
export function purchaseInvoiceDueFilter(query: FilterSource): PurchaseInvoiceDueFilter | undefined {
  const value = query.filters.find((filter) => filter.field === 'due')?.value
  return PURCHASE_INVOICE_DUE_FILTERS.find((due) => due === value)
}

/** "Zurückgehalten" filter (`filter_hold`): bills with an active "do not pay" mark (AUT-4911); any other value is ignored. */
export function purchaseInvoiceHoldFilter(query: FilterSource): 'active' | undefined {
  return query.filters.some((filter) => filter.field === 'hold' && filter.value === 'active') ? 'active' : undefined
}

export const PURCHASE_INVOICE_DOCUMENT_FILTERS = ['missing'] as const
export type PurchaseInvoiceDocumentFilter = (typeof PURCHASE_INVOICE_DOCUMENT_FILTERS)[number]

/** "Ohne Beleg" filter (`filter_document`): bills without an original document; any other value is ignored. */
export function purchaseInvoiceDocumentFilter(query: FilterSource): PurchaseInvoiceDocumentFilter | undefined {
  const value = query.filters.find((filter) => filter.field === 'document')?.value
  return PURCHASE_INVOICE_DOCUMENT_FILTERS.find((document) => document === value)
}
