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
