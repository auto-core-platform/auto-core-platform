import { useState } from 'react'
import { fetchCustomerInvoiceHistoryPage } from '@/api/customers'
import type { CustomerDetailResponse, InvoiceSummary } from './customer-detail-model'

export type CustomerInvoiceHistory = {
  invoices: InvoiceSummary[]
  totalCount: number
  hasMore: boolean
  isLoadingMore: boolean
  loadFailed: boolean
  loadMore: () => void
}

/** Invoices of the detail response plus the pages loaded on demand. */
export function useCustomerInvoiceHistory(customer: CustomerDetailResponse): CustomerInvoiceHistory {
  const [extraPages, setExtraPages] = useState<{ page: number; invoices: InvoiceSummary[] }>({ page: 1, invoices: [] })
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)

  const firstPage = customer.invoices ?? []
  const firstIds = new Set(firstPage.map((invoice) => invoice.id))
  const invoices = [...firstPage, ...extraPages.invoices.filter((invoice) => !firstIds.has(invoice.id))]
  const totalCount = customer.invoices_meta?.totalCount ?? invoices.length
  const hasMore = invoices.length < totalCount

  const loadMore = () => {
    if (isLoadingMore) return
    setIsLoadingMore(true)
    setLoadFailed(false)
    const nextPage = extraPages.page + 1
    fetchCustomerInvoiceHistoryPage(customer.id, nextPage)
      .then((result) =>
        setExtraPages((current) => ({
          page: nextPage,
          invoices: [...current.invoices, ...(result.invoices as unknown as InvoiceSummary[])],
        })),
      )
      .catch(() => setLoadFailed(true))
      .finally(() => setIsLoadingMore(false))
  }

  return { invoices, totalCount, hasMore, isLoadingMore, loadFailed, loadMore }
}
