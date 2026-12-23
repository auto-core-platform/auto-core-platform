import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import type { ColumnFiltersState } from '@tanstack/react-table'
import { usePurchaseInvoiceListState } from '@/api/purchase-invoice-list'
import { purchaseInvoiceDetailQueryOptions } from '@/api/usePurchaseInvoices'
import {
  purchaseInvoiceDueFilter,
  purchaseInvoiceVendorFilter,
  type PurchaseInvoiceDueFilter,
} from '@/api/purchase-invoice-filters'
import type { PurchaseInvoice } from '@/api/types'
import { DataTable } from '@/components/data-table/DataTable'
import { VendorCombobox } from '@/components/purchase-invoices/VendorCombobox'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { scheduleDetailPrefetch } from '@/lib/intent-prefetch'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { PayablesDueFilter } from '@/components/finance/payables-due-filter'
import { usePayablesColumns } from './payables-columns'

function withColumnFilter(previous: ColumnFiltersState, id: string, value: string | undefined): ColumnFiltersState {
  const rest = previous.filter((filter) => filter.id !== id)
  return value ? [...rest, { id, value }] : rest
}

/** Open incoming bills: only posted bills with an open amount, so the status is fixed to POSTED. */
export default function PayablesPage() {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { queryParams, ...tableState } = useDataTableQuery({
    defaultPageSize: 10,
    initialSorting: [{ id: 'due_date', desc: false }],
  })
  const due = purchaseInvoiceDueFilter(queryParams)
  const columns = usePayablesColumns(due === 'pay_week')
  const list = usePurchaseInvoiceListState({
    ...queryParams,
    filters: [...queryParams.filters.filter((filter) => filter.field !== 'status'), { field: 'status', value: 'POSTED' }],
  })
  const setFilter = (id: string, value: string | undefined) =>
    tableState.setColumnFilters((previous) => withColumnFilter(previous, id, value))
  const setDueFilter = (value: PurchaseInvoiceDueFilter | undefined) => {
    // "Pay this week" starts in the order of the next pay date, whatever column was sorted before.
    if (value === 'pay_week') tableState.setSorting([{ id: 'due_date', desc: false }])
    setFilter('due', value)
  }

  return (
    <>
      <div className={PAGE_HEADER_ROW}>
        <h1 className='min-w-0 text-2xl font-semibold tracking-tight'>{t('payables.title')}</h1>
      </div>
      <DataTable
        columns={columns}
        data={list.bills}
        saveViewTitle={t('payables.saveViewTitle')}
        emptyStateMessage={t('payables.empty')}
        {...list.tableProps}
        toolbarFilters={
          <div className='flex flex-wrap items-center gap-2'>
            <PayablesDueFilter active={due} onChange={setDueFilter} />
            <VendorCombobox
              value={purchaseInvoiceVendorFilter(queryParams)}
              clearLabel={t('purchaseBills.list.vendorFilterAll')}
              onChange={(vendorId) => setFilter('vendorId', vendorId)}
              onClear={() => setFilter('vendorId', undefined)}
            />
          </div>
        }
        rowBehaviour={{
          onRowClick: (bill: PurchaseInvoice) => navigate(`/purchase-bills/${bill.id}`),
          onRowPrefetch: (bill: PurchaseInvoice) => scheduleDetailPrefetch(queryClient, purchaseInvoiceDetailQueryOptions(bill.id)),
        }}
        {...tableState}
      />
    </>
  )
}
