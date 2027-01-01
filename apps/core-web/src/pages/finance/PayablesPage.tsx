import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import type { ColumnFiltersState, OnChangeFn } from '@tanstack/react-table'
import { usePurchaseInvoiceListState } from '@/api/purchase-invoice-list'
import { purchaseInvoiceDetailQueryOptions } from '@/api/usePurchaseInvoices'
import {
  purchaseInvoiceDueFilter,
  purchaseInvoiceHoldFilter,
  purchaseInvoiceVendorFilter,
  type PurchaseInvoiceDueFilter,
} from '@/api/purchase-invoice-filters'
import type { PurchaseInvoice } from '@/api/types'
import { DataTable } from '@/components/data-table/DataTable'
import { VendorCombobox } from '@/components/purchase-invoices/VendorCombobox'
import { buildUpdatedSearchParams, useDataTableQuery } from '@/hooks/useDataTableQuery'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { scheduleDetailPrefetch } from '@/lib/intent-prefetch'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { listOriginState } from '@/lib/list-origin'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { PayablesDueFilter } from '@/components/finance/payables-due-filter'
import { PayablesExpectedCredits } from '@/features/vendor-credit-notes/ExpectedSupplierCredits'
import { PayablesCreditNotes } from '@/features/vendor-credit-notes/VendorCreditNotesCard'
import { VendorPayablesSummary } from '@/pages/vendors/vendor-invoices-tab'
import { PayablesSkontoSortButton } from '@/components/finance/payables-skonto-sort-button'
import { usePayablesColumns } from './payables-columns'
import { PayablesSummary } from './PayablesSummary'
import { DASHBOARD_WIDGET_SOURCE_PURCHASE_BILLS } from '@/features/dashboard-widgets/sources'
import { ListSiteScopeNote } from '@/features/site-scope/SiteScopeNote'
import { usePageWithinList } from '@/hooks/use-page-within-list'
import { useAccess } from '@/access/use-access'
import { can } from '@/access/access'
import { PayablesTypeSwitch } from './PayablesTypeSwitch'
import { VehiclePayablesView } from './vehicle-payables/VehiclePayablesView'

const DEFAULT_PAGE_SIZE = 10

function withColumnFilter(previous: ColumnFiltersState, id: string, value: string | undefined): ColumnFiltersState {
  const rest = previous.filter((filter) => filter.id !== id)
  return value ? [...rest, { id, value }] : rest
}

/** Payables: supplier bills, or vehicle purchases as their own type (`?type=vehicle`, AUT-4417). */
export default function PayablesPage() {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const { search } = useLocation()
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])
  const canReadVehiclePayables = can(access, 'vehicle_purchase.payable.read')
  const vehicle = canReadVehiclePayables && new URLSearchParams(search).get('type') === 'vehicle'
  return (
    <>
      <div className={PAGE_HEADER_ROW}>
        <div className='min-w-0'>
          <h1 className='text-2xl font-semibold tracking-tight'>{t('payables.title')}</h1>
          <ListSiteScopeNote />
        </div>
      </div>
      {canReadVehiclePayables ? <PayablesTypeSwitch vehicle={vehicle} /> : null}
      {vehicle ? <VehiclePayablesView /> : <BillPayables />}
    </>
  )
}

/** Open incoming bills: only posted bills with an open amount, so the status is fixed to POSTED. */
function BillPayables() {
  const { t } = useTranslation('finance')
  const navigate = useNavigate()
  const location = useLocation()
  const queryClient = useQueryClient()
  const { queryParams, ...tableState } = useDataTableQuery({
    defaultPageSize: DEFAULT_PAGE_SIZE,
    initialSorting: [{ id: 'due_date', desc: false }],
  })
  const due = purchaseInvoiceDueFilter(queryParams)
  const columns = usePayablesColumns(due === 'pay_week')
  const list = usePurchaseInvoiceListState({
    ...queryParams,
    filters: [...queryParams.filters.filter((filter) => filter.field !== 'status'), { field: 'status', value: 'POSTED' }],
  })
  const vendorFilter = purchaseInvoiceVendorFilter(queryParams)
  usePageWithinList(queryParams.page, list.tableProps)
  // Another set of bills starts on page 1 (due filter, vendor, search). A URL change (Back) keeps its own page.
  const toFirstPage = () => tableState.setPagination((previous) => ({ ...previous, pageIndex: 0 }))
  const setColumnFilters: OnChangeFn<ColumnFiltersState> = (updater) => {
    tableState.setColumnFilters(updater)
    toFirstPage()
  }
  const setGlobalFilter: OnChangeFn<string> = (updater) => {
    tableState.setGlobalFilter(updater)
    toFirstPage()
  }
  const setFilter = (id: string, value: string | undefined) =>
    setColumnFilters((previous) => withColumnFilter(previous, id, value))
  const setDueFilter = (value: PurchaseInvoiceDueFilter | undefined) => {
    // "Pay this week" starts in the order of the next pay date, whatever column was sorted before.
    if (value === 'pay_week') tableState.setSorting([{ id: 'due_date', desc: false }])
    setFilter('due', value)
  }
  // Built from the table state: the address bar follows it only after a delay.
  const openBill = (bill: PurchaseInvoice) => {
    const search = buildUpdatedSearchParams(new URLSearchParams(location.search), {
      ...tableState,
      defaultPageSize: DEFAULT_PAGE_SIZE,
    }).toString()
    navigate(`/purchase-bills/${bill.id}`, {
      state: listOriginState({
        path: APP_ROUTE_PATHS.payables,
        search: search ? `?${search}` : '',
        ids: list.bills.map((row) => row.id),
      }),
    })
  }

  return (
    <>
      <PayablesSummary
        query={queryParams}
        onSelectDue={setDueFilter}
        heldOnly={purchaseInvoiceHoldFilter(queryParams) === 'active'}
        onHeldOnlyChange={(heldOnly) => setFilter('hold', heldOnly ? 'active' : undefined)}
      />
      <DataTable
        columns={columns}
        data={list.bills}
        saveViewTitle={t('payables.saveViewTitle')}
        emptyStateMessage={t('payables.empty')}
        dashboardSource={DASHBOARD_WIDGET_SOURCE_PURCHASE_BILLS}
        {...list.tableProps}
        exportAllRows={list.exportAllRows}
        toolbarFilters={
          <div className='flex flex-wrap items-center gap-2'>
            <PayablesDueFilter active={due} onChange={setDueFilter} />
            <PayablesSkontoSortButton sorting={tableState.sorting} onChange={tableState.setSorting} />
            <VendorCombobox
              value={vendorFilter}
              clearLabel={t('purchaseBills.list.vendorFilterAll')}
              onChange={(vendorId) => setFilter('vendorId', vendorId)}
              onClear={() => setFilter('vendorId', undefined)}
            />
          </div>
        }
        rowBehaviour={{
          onRowClick: openBill,
          onRowPrefetch: (bill: PurchaseInvoice) => scheduleDetailPrefetch(queryClient, purchaseInvoiceDetailQueryOptions(bill.id)),
        }}
        {...tableState}
        setColumnFilters={setColumnFilters}
        setGlobalFilter={setGlobalFilter}
      />
      <div className='mt-4 space-y-4'>
        {vendorFilter && <VendorPayablesSummary vendorId={vendorFilter} />}
        <PayablesExpectedCredits vendorId={vendorFilter} />
        <PayablesCreditNotes vendorId={vendorFilter} />
      </div>
    </>
  )
}
