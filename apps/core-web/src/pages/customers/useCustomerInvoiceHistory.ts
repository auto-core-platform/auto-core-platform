import { fetchCustomerInvoiceHistoryPage } from '@/api/customers'
import { useHistoryPages, type HistoryPages } from '@/hooks/useHistoryPages'
import type { CustomerDetailResponse, InvoiceSummary } from './customer-detail-model'

export type CustomerInvoiceHistory = Omit<HistoryPages<InvoiceSummary>, 'rows'> & {
  invoices: InvoiceSummary[]
}

async function fetchInvoices(customerId: string, page: number): Promise<InvoiceSummary[]> {
  const result = await fetchCustomerInvoiceHistoryPage(customerId, page)
  return result.invoices as unknown as InvoiceSummary[]
}

/** Invoices of the detail response plus the pages loaded on demand. */
export function useCustomerInvoiceHistory(customer: CustomerDetailResponse): CustomerInvoiceHistory {
  const { rows, ...history } = useHistoryPages(
    customer.id,
    customer.invoices ?? [],
    customer.invoices_meta?.totalCount,
    fetchInvoices,
  )
  return { ...history, invoices: rows }
}
