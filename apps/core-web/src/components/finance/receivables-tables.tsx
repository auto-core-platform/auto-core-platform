import { useMemo } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useReceivableCustomers, useReceivableInvoices } from '@/api/receivables'
import { invoiceDetailQueryOptions } from '@/api/sales'
import { canOpenBackOfficeDetail } from '@/features/actions/action-role-predicates'
import { useActionAccess } from '@/features/actions/use-action-access'
import { scheduleDetailPrefetch } from '@/lib/intent-prefetch'
import { can } from '@/access/access'
import { DataTable } from '@/components/data-table/DataTable'
import type { DataTableInfiniteProps } from '@/components/data-table/data-table-props'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { hasReceivablesFilter, type ReceivablesFilter } from '@/lib/receivables-filter'
import { useDunningVisible } from './dunning/use-dunning-visible'
import { CustomerPaymentButton } from './customer-payment-button'
import { CustomerTransferDialog, type PayingCustomer } from './CustomerTransferDialog'
import { customerColumns, invoiceColumns } from './receivables-columns'
import { ReceivableContactDialog } from './receivable-contact-dialog'
import { useReceivableContact } from './use-receivable-contact'
import { useReceivableFlags } from './use-receivable-flags'
import { useCustomerPayment } from './use-customer-payment'
import { useReceivablesScope } from './use-receivables-scope'

const PAGE_SIZE = 50
const INVOICE_SORT_FIELDS = new Set(['dueDate', 'daysOverdue', 'outstanding', 'invoiceNumber', 'customer'])

/** The one customer the list is filtered to, once a row names them. */
function filteredCustomer(
  customerId: string | undefined,
  rows: ReadonlyArray<{ customerId: string; customerName: string }>,
): PayingCustomer[] {
  // While a new filter loads, the list still shows the previous customer's rows.
  const row = rows.find((candidate) => candidate.customerId === customerId)
  return row ? [{ id: row.customerId, name: row.customerName }] : []
}

/** Filters that hide some open invoices of a listed customer; the statement still shows all of them. */
function narrowsInvoices(filter: ReceivablesFilter): boolean {
  // Customer and customer type only choose rows, never invoices of a row.
  return hasReceivablesFilter({ ...filter, customerId: undefined, customerType: undefined })
}

type ListQuery = {
  isPending: boolean
  isFetching: boolean
  isPlaceholderData: boolean
  isError: boolean
  isFetchNextPageError: boolean
  isFetchingNextPage: boolean
  hasNextPage: boolean
  fetchNextPage: () => unknown
  refetch: () => unknown
}

function listTableProps(query: ListQuery, queryKey: readonly unknown[], rowCount: number, totalCount?: number) {
  const infinite: DataTableInfiniteProps = {
    queryKey,
    hasNextPage: query.hasNextPage,
    isFetchingNextPage: query.isFetchingNextPage,
    isFetchNextPageError: query.isFetchNextPageError,
    fetchNextPage: query.fetchNextPage,
    totalCount: totalCount === undefined ? undefined : { count: totalCount, isCapped: false },
  }
  return {
    isLoading: query.isPending,
    isFetching: query.isFetching,
    isPlaceholderData: query.isPlaceholderData,
    isError: query.isError && !query.isFetchNextPageError,
    onRetry: () => void query.refetch(),
    hasUsableData: rowCount > 0,
    infinite,
  }
}

export function ReceivableInvoicesTable({ filter }: { filter: ReceivablesFilter }) {
  const { t } = useTranslation('finance')
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const access = useActionAccess()
  const { queryParams, ...tableState } = useDataTableQuery({
    defaultPageSize: PAGE_SIZE,
    initialSorting: [{ id: 'dueDate', desc: false }],
  })
  const sort = useMemo(
    () => ({
      field: queryParams.sortField && INVOICE_SORT_FIELDS.has(queryParams.sortField) ? queryParams.sortField : undefined,
      direction: queryParams.sortDirection,
    }),
    [queryParams.sortField, queryParams.sortDirection],
  )
  const list = useReceivableInvoices(filter, sort)
  const dunning = useDunningVisible()
  const flags = useReceivableFlags(list.rows)
  const scope = useReceivablesScope()
  const site = scope.sites.length > 0
  const company = scope.companies.length > 0
  const columns = useMemo(() => invoiceColumns(t, { dunning, site, company, onFlag: flags.onFlag }), [t, dunning, site, company, flags.onFlag])
  const customers = useMemo(() => filteredCustomer(filter.customerId, list.rows), [filter.customerId, list.rows])
  const payment = useCustomerPayment(customers)
  return (
    <div className='space-y-2'>
      {flags.dialog}
      {customers.length > 0 ? (
        <div className='flex justify-end'>
          <CustomerPaymentButton customerId={customers[0].id} payment={payment} />
        </div>
      ) : null}
      <CustomerTransferDialog customer={payment.paying} onClose={payment.close} />
      <DataTable
        columns={columns}
        data={list.rows}
        {...listTableProps(list.query, list.queryKey, list.rows.length, list.totalCount)}
        saveViewTitle={t('receivables.saveViewTitle')}
        enableCsvExport={false}
        hideSearch
        emptyStateMessage={hasReceivablesFilter(filter) ? t('receivables.emptyFiltered') : t('receivables.empty')}
        rowBehaviour={{
          onRowClick: (row) => navigate(APP_ROUTE_PATHS.salesInvoiceDetail.replace(':id', row.id)),
          onRowPrefetch: (row) => {
            if (!canOpenBackOfficeDetail(access)) return
            scheduleDetailPrefetch(queryClient, invoiceDetailQueryOptions(row.id))
          },
        }}
        {...tableState}
        // The URL `search` belongs to the page's search box; the table must not offer a second reset for it.
        globalFilter=''
      />
    </div>
  )
}

export function ReceivableCustomersTable({
  filter,
  onOpenCustomerInvoices,
}: {
  filter: ReceivablesFilter
  onOpenCustomerInvoices: (customerId: string) => void
}) {
  const { t } = useTranslation('finance')
  const { queryParams, ...tableState } = useDataTableQuery({
    defaultPageSize: PAGE_SIZE,
    initialSorting: [{ id: 'openTotal', desc: true }],
  })
  const list = useReceivableCustomers(filter, queryParams.sortDirection)
  const contact = useReceivableContact(list.rows)
  const contactButton = contact.button
  const customers = useMemo(() => list.rows.map((row) => ({ id: row.customerId, name: row.customerName })), [list.rows])
  const { access, definitions, record, context, paying, close } = useCustomerPayment(customers)
  const columns = useMemo(
    () =>
      customerColumns(t, (row) => (
        <>
          {contactButton(row)}
          {can(access, 'invoice.transfer.record') ? (
            <CustomerPaymentButton customerId={row.customerId} payment={{ access, definitions, record, context }} />
          ) : null}
        </>
      )),
    [t, contactButton, access, definitions, record, context],
  )
  return (
    <div className='space-y-2'>
      <ReceivableContactDialog customer={contact.asked} onClose={contact.close} />
      <CustomerTransferDialog customer={paying} onClose={close} />
      {narrowsInvoices(filter) ? <p className='text-sm text-muted-foreground'>{t('receivables.statement.allOpenNote')}</p> : null}
      <DataTable
        columns={columns}
        data={list.rows}
        {...listTableProps(list.query, list.queryKey, list.rows.length)}
        saveViewTitle={t('receivables.saveViewTitle')}
        enableCsvExport={false}
        hideSearch
        emptyStateMessage={hasReceivablesFilter(filter) ? t('receivables.emptyFiltered') : t('receivables.empty')}
        rowBehaviour={{ onRowClick: (row) => onOpenCustomerInvoices(row.customerId) }}
        {...tableState}
        // The URL `search` belongs to the page's search box; the table must not offer a second reset for it.
        globalFilter=''
      />
    </div>
  )
}
