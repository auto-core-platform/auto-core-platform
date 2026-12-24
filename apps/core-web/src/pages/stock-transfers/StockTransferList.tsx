import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { useStockTransfers, type StockTransfer } from '@/api/stock-transfers'
import { useAccess } from '@/access/use-access'
import { DASHBOARD_WIDGET_SOURCE_STOCK_TRANSFERS } from '@/features/dashboard-widgets/sources'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { DataTablePendingIcon, InteractionErrorMarker, isDataTablePendingRow } from '@/components/data-table/data-table-states'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { createStockTransferCreateAction } from '@/features/actions/stock-transfer-actions'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import type { PendingCreateRow } from '@/features/interaction/use-list-pending-create'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { formatDate } from '@/lib/format'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { receiptProgress, RECEIPT_PROGRESS_LABEL_KEYS, TransferStatusBadge } from './stock-transfer-progress'
import { hasQtyDeviation } from './stock-transfer-detail-logic'
import { StockTransferCreateDialog } from './StockTransferCreateDialog'
import { useStockTransferPendingCreate } from './useStockTransferPendingCreate'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { formatNeededBy, WorkshopOrderLink } from './stock-transfer-context-display'
import { StockTransferLinesSummary } from './StockTransferLinesSummary'
import { StockTransferListFilters } from './StockTransferListFilters'
import { useStockTransferListView } from './useStockTransferListView'

function siteLabel(siteId: string, siteName: string | null | undefined) {
  return siteName ?? siteId
}

function TransferNumberCell({
  transfer,
  onDismiss,
  onEdit,
}: {
  transfer: StockTransfer
  onDismiss: (localId: string) => void
  onEdit: (localId: string) => void
}) {
  const { t } = useTranslation('common')
  if (!isDataTablePendingRow(transfer)) {
    return (
      <Link to={`/stock-transfers/${transfer.id}`} className="font-medium hover:underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center">
        {transfer.transferNumber}
      </Link>
    )
  }
  const failure = (transfer as PendingCreateRow<StockTransfer>).pendingFailure
  return (
    <div>
      <DataTablePendingIcon label={t('dataTable.loading.pendingRow')} />
      {failure ? (
        <InteractionErrorMarker
          message={failure}
          action={{ label: t('dataTable.loading.edit'), onClick: () => onEdit(transfer.id) }}
          onDismiss={() => onDismiss(transfer.id)}
        />
      ) : null}
    </div>
  )
}

/**
 * Stable renderer: DataTable mounts `cell` as a component, so an inline function in `columns` remounts the cell whenever
 * `t` changes. That happens each time a lazy locale bundle arrives after the page load, and closed an open parts popover.
 */
function LinesCell({ row }: { row: { original: StockTransfer } }) {
  return isDataTablePendingRow(row.original) ? null : <StockTransferLinesSummary lines={row.original.lines} />
}

export default function StockTransferList() {
  const { t } = useTranslation('inventory')
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])

  const navigate = useNavigate()
  const [createOpen, setCreateOpen] = useState(false)
  const { queryParams, ...tableState } = useDataTableQuery({ defaultPageSize: 25 })
  const { data = [], isLoading, dataUpdatedAt } = useStockTransfers()
  const view = useStockTransferListView(data, queryParams)
  const filteredData = view.rows

  const access = useAccess()
  const createAction = useMemo(() => createStockTransferCreateAction(t), [t])
  useActionParamOpen(ENTITY_ACTION_IDS.stockTransferCreate, () => setCreateOpen(true))
  const pending = useStockTransferPendingCreate(filteredData, dataUpdatedAt)

  const columns: ColumnDef<StockTransfer>[] = useMemo(
    () => [
      {
        accessorKey: 'transferNumber',
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('stockTransfers.list.columns.transferNumber')} />
        ),
        cell: ({ row }) => <TransferNumberCell transfer={row.original} onDismiss={pending.dismiss} onEdit={pending.edit} />,
      },
      {
        accessorKey: 'fromSiteName',
        meta: { mobile: 'subtitle' as const },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('stockTransfers.list.columns.from')} />
        ),
        cell: ({ row }) => (
          <span>
            {siteLabel(row.original.fromSiteId, row.original.fromSiteName)}
            {/* Phone card: one line "Von → Nach"; the table has its own "Nach" column. */}
            <span className="md:hidden"> → {siteLabel(row.original.toSiteId, row.original.toSiteName)}</span>
          </span>
        ),
      },
      {
        accessorKey: 'toSiteName',
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('stockTransfers.list.columns.to')} />
        ),
        cell: ({ row }) => siteLabel(row.original.toSiteId, row.original.toSiteName),
      },
      {
        accessorKey: 'status',
        meta: { mobile: 'status' as const },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('stockTransfers.list.columns.status')} />
        ),
        cell: ({ row }) =>
          isDataTablePendingRow(row.original) ? null : (
            <span className="inline-flex flex-wrap items-center gap-2">
              <TransferStatusBadge transfer={row.original} />
              {hasQtyDeviation(row.original) ? (
                <span className="text-xs text-warning">{t('stockTransfers.list.partialApproval')}</span>
              ) : null}
            </span>
          ),
      },
      {
        accessorKey: 'receiptProgress',
        header: t('stockTransfers.list.columns.receiptProgress'),
        enableSorting: false,
        cell: ({ row }) => {
          const progress = receiptProgress(row.original)
          return progress ? t(RECEIPT_PROGRESS_LABEL_KEYS[progress]) : ''
        },
        meta: {
          defaultHidden: true,
          mobile: 'hidden' as const,
          filter: {
            type: 'faceted' as const,
            title: t('stockTransfers.list.columns.receiptProgress'),
            options: [
              { value: 'CLARIFICATION', label: t('stockTransfers.progress.clarification') },
              { value: 'PARTIAL', label: t('stockTransfers.progress.partial') },
              { value: 'DIFFERENCE', label: t('stockTransfers.progress.difference') },
            ],
          },
        },
      },
      {
        accessorKey: 'createdAt',
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('stockTransfers.list.columns.requested')} />
        ),
        cell: ({ row }) => (isDataTablePendingRow(row.original) ? null : formatDate(row.original.createdAt)),
      },
      {
        id: 'neededBy',
        accessorFn: (transfer) => transfer.neededBy ?? '',
        meta: { mobile: 'additional' as const },
        header: t('stockTransfers.list.columns.neededBy'),
        enableSorting: false,
        cell: ({ row }) => formatNeededBy(row.original.neededBy),
      },
      {
        id: 'workshopOrderNumber',
        accessorFn: (transfer) => transfer.workshopOrderNumber ?? '',
        meta: { mobile: 'additional' as const },
        header: t('stockTransfers.list.columns.workshopOrder'),
        enableSorting: false,
        cell: ({ row }) => <WorkshopOrderLink transfer={row.original} />,
      },
      {
        accessorKey: 'lines',
        header: t('stockTransfers.list.columns.lines'),
        enableSorting: false,
        meta: { mobile: 'details' as const },
        cell: LinesCell,
      },
    ],
    [pending.dismiss, pending.edit, t],
  )

  return (
    <>
      <div className={PAGE_HEADER_ROW}>
        <div className="min-w-0 max-sm:w-full">
          <h1 className="text-2xl font-semibold tracking-tight">{t('stockTransfers.list.title')}</h1>
        </div>
        <RegistryActionButton
          action={createAction}
          record={{ id: '' }}
          runContext={{ openCreate: () => setCreateOpen(true) }}
          access={access}
          variant="default"
          className="max-sm:min-h-11"
        />
      </div>

      <DataTable
        columns={columns}
        data={pending.rows}
        dashboardSource={DASHBOARD_WIDGET_SOURCE_STOCK_TRANSFERS}
        saveViewTitle={t('stockTransfers.list.saveViewTitle')}
        pageCount={1}
        pageSizeOptions={[]}
        isLoading={isLoading && pending.rows.length === filteredData.length}
        bypassSkeleton={pending.rows.length !== filteredData.length}
        searchPlaceholder={t('stockTransfers.list.searchPlaceholder')}
        toolbarFilters={
          <StockTransferListFilters
            {...view.filterBar}
            onChange={tableState.setColumnFilters}
          />
        }
        rowBehaviour={{ onRowClick: (row) => navigate(`/stock-transfers/${row.id}`) }}
        {...tableState}
      />

      <StockTransferCreateDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreate={pending.submit}
        draft={pending.draft}
        onDraftConsumed={pending.clearDraft}
      />
    </>
  )
}
