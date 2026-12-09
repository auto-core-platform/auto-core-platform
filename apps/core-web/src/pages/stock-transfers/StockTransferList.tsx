import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { useStockTransfers, type StockTransfer } from '@/api/stock-transfers'
import { useAccess } from '@/access/use-access'
import { useAuthSession } from '@/api/auth-session'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { StatusBadge } from '@/components/status/StatusBadge'
import { DataTablePendingIcon, InteractionErrorMarker, isDataTablePendingRow } from '@/components/data-table/data-table-states'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { createStockTransferCreateAction } from '@/features/actions/stock-transfer-actions'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import type { PendingCreateRow } from '@/features/interaction/use-list-pending-create'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { formatDate } from '@/lib/format'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { StockTransferCreateDialog } from './StockTransferCreateDialog'
import { useStockTransferPendingCreate } from './useStockTransferPendingCreate'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { StockTransferListFilters } from './StockTransferListFilters'
import {
  TODO_FILTER_ID,
  filterTransfersByStatusAndTodo,
  hasStepForSite,
  isTodoFilterActive,
} from './stock-transfer-list-filters'

function siteLabel(siteId: string, siteName: string | null | undefined) {
  return siteName ?? siteId
}

function TransferNumberCell({
  transfer,
  onDismiss,
}: {
  transfer: StockTransfer
  onDismiss: (localId: string) => void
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
      {failure ? <InteractionErrorMarker message={failure} onDismiss={() => onDismiss(transfer.id)} /> : null}
    </div>
  )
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
  const { data: session } = useAuthSession()
  const activeSiteId = session?.activeSiteId ?? null
  const todoCount = useMemo(() => data.filter((row) => hasStepForSite(row, activeSiteId)).length, [data, activeSiteId])

  const filteredData = useMemo(() => {
    const search = queryParams.search?.trim().toLowerCase()
    let rows = filterTransfersByStatusAndTodo(data, queryParams.filters, activeSiteId)

    for (const filter of queryParams.filters) {
      if (filter.field === 'status' || filter.field === TODO_FILTER_ID) continue
      rows = rows.filter((row) => {
        const value = (row as Record<string, unknown>)[filter.field]
        return String(value ?? '') === filter.value
      })
    }

    if (search) {
      rows = rows.filter((row) =>
        [
          row.transferNumber,
          row.fromSiteName,
          row.toSiteName,
          row.status,
        ]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(search)),
      )
    }

    if (queryParams.sortField) {
      const direction = queryParams.sortDirection === 'desc' ? -1 : 1
      const field = queryParams.sortField
      rows.sort((left, right) => {
        const leftValue = String((left as Record<string, unknown>)[field] ?? '')
        const rightValue = String((right as Record<string, unknown>)[field] ?? '')
        return leftValue.localeCompare(rightValue) * direction
      })
    }

    return rows
  }, [activeSiteId, data, queryParams.filters, queryParams.search, queryParams.sortDirection, queryParams.sortField])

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
        cell: ({ row }) => <TransferNumberCell transfer={row.original} onDismiss={pending.dismiss} />,
      },
      {
        accessorKey: 'fromSiteName',
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('stockTransfers.list.columns.from')} />
        ),
        cell: ({ row }) => siteLabel(row.original.fromSiteId, row.original.fromSiteName),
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
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('stockTransfers.list.columns.status')} />
        ),
        cell: ({ row }) => (isDataTablePendingRow(row.original) ? null : <StatusBadge status={row.original.status} />),
      },
      {
        accessorKey: 'createdAt',
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('stockTransfers.list.columns.requested')} />
        ),
        cell: ({ row }) => (isDataTablePendingRow(row.original) ? null : formatDate(row.original.createdAt)),
      },
      {
        accessorKey: 'lines',
        header: t('stockTransfers.list.columns.lines'),
        enableSorting: false,
        cell: ({ row }) => (isDataTablePendingRow(row.original) ? null : row.original.lines.length),
      },
    ],
    [pending.dismiss, t],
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
        saveViewTitle={t('stockTransfers.list.saveViewTitle')}
        pageCount={1}
        pageSizeOptions={[]}
        isLoading={isLoading && pending.rows.length === filteredData.length}
        bypassSkeleton={pending.rows.length !== filteredData.length}
        searchPlaceholder={t('stockTransfers.list.searchPlaceholder')}
        toolbarFilters={
          <StockTransferListFilters
            statusFilter={queryParams.filters.find((filter) => filter.field === 'status')?.value}
            todoActive={isTodoFilterActive(queryParams.filters)}
            todoCount={todoCount}
            hasActiveSite={activeSiteId !== null}
            onChange={tableState.setColumnFilters}
          />
        }
        rowBehaviour={{ onRowClick: (row) => navigate(`/stock-transfers/${row.id}`) }}
        {...tableState}
      />

      <StockTransferCreateDialog open={createOpen} onOpenChange={setCreateOpen} onCreate={pending.submit} />
    </>
  )
}
