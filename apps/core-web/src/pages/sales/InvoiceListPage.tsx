import { useEffect, useMemo } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ListSiteScopeNote } from '@/features/site-scope/SiteScopeNote'
import { useMySites } from '@/api/sites'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { type LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { getInvoiceOverdueDays } from '@/lib/invoice-overdue'
import { formatInvoiceCustomerName, splitInvoiceStatusFilter, useInvoiceListState } from '@/api/invoice-list'
import { invoiceDetailQueryOptions } from '@/api/sales'
import type { InvoiceListEntry } from '@/api/types'
import { isDataTablePendingRow } from '@/components/data-table/data-table-states'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import {
  DataTableStatusQuickFilters,
  statusesWithoutQuickFilter,
  toggleQuickFilter,
} from '@/components/data-table/data-table-status-quick-filters'
import {
  removeStatusFromColumnFilters,
} from '@/components/data-table/data-table-status-filter-chips'
import { canOpenBackOfficeDetail } from '@/features/actions/action-role-predicates'
import { toDataTableContextActions } from '@/features/actions/entity-action'
import { createInvoiceDownloadAction, invoiceDiscardDraftAction, useInvoicePdfActionContext } from '@/features/actions/invoice-actions'
import { useRegistryRowShortcuts } from '@/features/shortcuts/use-registry-row-shortcuts'
import { useActionAccess } from '@/features/actions/use-action-access'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { DASHBOARD_WIDGET_SOURCE_INVOICES } from '@/features/dashboard-widgets/sources'
import { scheduleDetailPrefetch } from '@/lib/intent-prefetch'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import {
  InvoiceCustomerCell,
  InvoiceSiteCell,
  InvoiceDateCell,
  InvoiceDueDateCell,
  InvoiceNumberCell,
  InvoiceOutstandingCell,
  InvoicePaidCell,
  InvoiceStatusCell,
  InvoiceTotalCell,
  InvoiceVehicleCell,
  invoiceVehicleLabel,
} from './invoice-list-cells'
import { NewInvoiceEntry } from './InvoiceOrderPickerDialog'
import { InvoiceBacklogSwitch } from './InvoiceViewTabs'
import { useDiscardSalesDraft } from './useDiscardSalesDraft'
import { useInvoicePendingCreate } from './useInvoicePendingCreate'
import { InvoiceStatusFilterChips, isStatusImpliedByFilter } from './InvoiceStatusBadge'

function UnknownStatusFilterNotice({ values }: { values: string[] }) {
  const { t } = useTranslation('sales')
  if (values.length === 0) return null
  return (
    <p role="status" className="text-sm text-muted-foreground" data-testid="invoice-unknown-status-filter">
      {t('invoices.list.unknownStatusFilter', { values: values.join(', ') })}
    </p>
  )
}

function useIsMultiSite() {
  return (useMySites().data?.length ?? 0) > 1
}

/** Row actions of the list: the PDF (not while one is loading) and discarding a sales draft. */
function useInvoiceRowActions() {
  const { t } = useTranslation('sales')
  const { runContext: pdfContext, isLoading: isDownloadingPdf } = useInvoicePdfActionContext()
  const { discard } = useDiscardSalesDraft()
  const definitions = useMemo(
    () => [...(isDownloadingPdf ? [] : [createInvoiceDownloadAction(t)]), invoiceDiscardDraftAction(t)],
    [isDownloadingPdf, t],
  )
  const runContext = useMemo(() => ({ ...pdfContext, onDiscardDraft: discard }), [pdfContext, discard])
  return { definitions, runContext }
}

function columnKey(column: ColumnDef<InvoiceListEntry>): string {
  return (column as { accessorKey?: string }).accessorKey ?? column.id ?? ''
}

/** Status hides when a single status filter implies it; the site column shows only for tenants with several sites. */
function visibleInvoiceColumns(
  columns: ColumnDef<InvoiceListEntry>[],
  { hideStatusColumn, multiSite }: { hideStatusColumn: boolean; multiSite: boolean },
) {
  const hidden = new Set<string>()
  if (hideStatusColumn) hidden.add('status')
  if (!multiSite) hidden.add('site')
  return columns.filter((column) => !hidden.has(columnKey(column)))
}

export default function InvoiceListPage() {
  const { t } = useTranslation('sales')
  useEffect(() => {
    void ensureNamespaceLoaded('sales')
  }, [])
  const navigate = useNavigate()
  const multiSite = useIsMultiSite()
  const access = useActionAccess()
  const queryClient = useQueryClient()
  const { queryParams, ...tableState } = useDataTableQuery({
    defaultPageSize: 10,
    initialSorting: [{ id: 'date', desc: true }],
  })

  const { rows: data, dataUpdatedAt, tableProps } = useInvoiceListState(queryParams)
  const { definitions, runContext } = useInvoiceRowActions()
  useRegistryRowShortcuts({ access, definitions, runContext, records: data })
  const pending = useInvoicePendingCreate(data, dataUpdatedAt)
  const listLoading = Boolean(tableProps.isLoading) && pending.rows.length === data.length

  const { unknown: unknownStatuses, chipValue: statusFilter, single: singleStatusFilter } = splitInvoiceStatusFilter(queryParams.filters)
  const hideStatusColumn = Boolean(singleStatusFilter) && pending.rows.every((row) => (
    isDataTablePendingRow(row) || (isStatusImpliedByFilter(row, singleStatusFilter) && !(Number(row.paid_amount) > 0 && Number(row.outstanding_amount) > 0) && getInvoiceOverdueDays(row) === 0)
  ))

  // "Open" and "overdue" are derived by the API: issued or finalized with a remaining balance (overdue: due date passed).
  const quickFilterOptions = [
    { key: 'draft', label: t('invoices.list.quickFilters.draft'), statuses: ['DRAFT'] },
    { key: 'open', label: t('invoices.list.quickFilters.open'), statuses: ['OPEN'] },
    { key: 'overdue', label: t('invoices.list.quickFilters.overdue'), statuses: ['OVERDUE'] },
    { key: 'paid', label: t('invoices.list.quickFilters.paid'), statuses: ['PAID'] },
    { key: 'unsent', label: t('invoices.list.quickFilters.unsent'), statuses: ['UNSENT'] },
  ]

  const allColumns: ColumnDef<InvoiceListEntry>[] = [
    {
      accessorKey: 'invoice_number',
      meta: { mobile: 'title' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('invoices.list.columns.invoiceNumber')} compact="wide" />
      ),
      cell: ({ row }) => <InvoiceNumberCell invoice={row.original} />,
    },
    {
      accessorKey: 'date',
      meta: { mobile: 'details' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('invoices.list.columns.date')} compact="wide" />
      ),
      cell: ({ row }) => <InvoiceDateCell invoice={row.original} />,
    },
    {
      accessorKey: 'due_date',
      meta: { mobile: 'additional' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('invoices.list.columns.dueDate')} compact="wide" />
      ),
      cell: ({ row }) => <InvoiceDueDateCell invoice={row.original} />,
    },
    {
      id: 'customer',
      meta: { mobile: 'subtitle' },
      accessorFn: (row) => formatInvoiceCustomerName(row),
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('invoices.list.columns.customer')} compact="wide" />
      ),
      cell: ({ row, table }) => (
        <InvoiceCustomerCell
          invoice={row.original}
          onDismiss={pending.dismiss}
          onEdit={pending.edit}
          showVehicle={table.getColumn('vehicle')?.getIsVisible() ?? true}
        />
      ),
    },
    {
      id: 'vehicle',
      // AUT-1599: hidden by CSS below 2xl like Bezahlt; there the vehicle shows under the customer (also the phone subtitle).
      meta: { mobile: 'hidden', hideBelow2xl: true },
      enableSorting: false,
      accessorFn: (row) => Object.values(invoiceVehicleLabel(row)).filter(Boolean).join(' '),
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('invoices.list.columns.vehicle')} />
      ),
      cell: ({ row }) => <InvoiceVehicleCell invoice={row.original} />,
    },
    {
      id: 'site',
      accessorFn: (row) => row.site?.name ?? '',
      enableSorting: false,
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('invoices.list.columns.site')} />,
      cell: ({ row }) => <InvoiceSiteCell invoice={row.original} />,
    },
    {
      accessorKey: 'status',
      meta: { mobile: 'status' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('invoices.list.columns.status')} compact="wide" />
      ),
      cell: ({ row }) => <InvoiceStatusCell invoice={row.original} filteredStatus={singleStatusFilter} />,
    },
    {
      accessorKey: 'paid_amount',
      enableSorting: false,
      // AUT-1587: hidden by CSS below 2xl so Fällig am and Summe fit at 1280px; ?cols=, saved views and the CSV are unchanged.
      meta: { mobile: 'hidden', hideBelow2xl: true },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('invoices.list.columns.paid')} className="text-right" />
      ),
      cell: ({ row }) => <InvoicePaidCell invoice={row.original} />,
    },
    {
      accessorKey: 'outstanding_amount',
      enableSorting: false,
      meta: { mobile: 'hidden' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('invoices.list.columns.outstanding')} className="text-right" />
      ),
      cell: ({ row }) => <InvoiceOutstandingCell invoice={row.original} />,
    },
    {
      accessorKey: 'total_gross',
      meta: { mobile: 'trailing' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('invoices.list.columns.total')} compact="wide" />
      ),
      cell: ({ row }) => <InvoiceTotalCell invoice={row.original} />,
    },
  ]

  const columns = visibleInvoiceColumns(allColumns, { hideStatusColumn, multiSite })

  return (
    <>
      <div className={PAGE_HEADER_ROW}>
        <div className="min-w-0 max-sm:w-full">
          <h1 className="text-2xl font-semibold tracking-tight">{t('invoices.list.title')}</h1>
          <ListSiteScopeNote />
        </div>
        <NewInvoiceEntry access={access} submit={pending.submit} draft={pending.draft} onDraftConsumed={pending.clearDraft} />
      </div>

      <InvoiceBacklogSwitch>
      <UnknownStatusFilterNotice values={unknownStatuses} />

      <DataTable
        columns={columns}
        data={pending.rows}
        dashboardSource={DASHBOARD_WIDGET_SOURCE_INVOICES}
        {...tableProps}
        isLoading={listLoading}
        bypassSkeleton={pending.rows.length !== data.length}
        saveViewTitle={t('invoices.list.saveViewTitle')}
        searchPlaceholder={t('invoices.list.searchPlaceholder')}
        suggestionType="customer"
        suggestionsApplySearch
        toolbarFilters={
          <>
            <DataTableStatusQuickFilters
              statusFilter={statusFilter}
              options={quickFilterOptions}
              groupLabel={t('invoices.list.quickFilters.label')}
              testIdPrefix="invoice-quick-filter"
              onToggle={(statuses) => tableState.setColumnFilters((previous) => toggleQuickFilter(previous, statuses))}
            />
            <InvoiceStatusFilterChips
              statusFilter={statusesWithoutQuickFilter(statusFilter, quickFilterOptions)}
              onRemoveStatus={(status) =>
                tableState.setColumnFilters((previous) => removeStatusFromColumnFilters(previous, status))
              }
            />
          </>
        }
        rowBehaviour={{
          getRowContextActions: (row) => isDataTablePendingRow(row)
            ? []
            : toDataTableContextActions(definitions, access, row, runContext),
          onRowClick: (row) => {
            const path =
              row.status === 'DRAFT' && row.sales_order_id
                ? APP_ROUTE_PATHS.salesInvoiceEdit.replace(':id', row.id)
                : APP_ROUTE_PATHS.salesInvoiceDetail.replace(':id', row.id)
            navigate(path)
          },
          onRowPrefetch: (row) => {
            if (!canOpenBackOfficeDetail(access)) return
            scheduleDetailPrefetch(queryClient, invoiceDetailQueryOptions(row.id))
          },
        }}
        {...tableState}
      />
      </InvoiceBacklogSwitch>
    </>
  )
}
