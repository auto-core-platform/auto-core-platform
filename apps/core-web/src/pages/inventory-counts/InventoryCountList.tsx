import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { ColumnFiltersState } from '@tanstack/react-table'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { useAccess } from '@/access/use-access'
import { inventoryCountStatusFilter, useInventoryCountListState } from '@/api/inventory-count-list'
import { inventoryCountDetailQueryOptions, type InventoryCount } from '@/api/inventory-counts'
import { DataTable } from '@/components/data-table/DataTable'
import { StatusBadge } from '@/components/status/StatusBadge'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { createInventoryCountCreateAction } from '@/features/actions/inventory-count-actions'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { formatIsoDateOnly } from '@/lib/format'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { scheduleDetailPrefetch } from '@/lib/intent-prefetch'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { viennaToday } from '@/lib/remaining-days'
import { InventoryCountCreateDialog } from './InventoryCountCreateDialog'
import { InventoryCountStatusFilter } from './InventoryCountStatusFilter'
import { overdueDays } from './inventory-count-logic'

function withStatusFilter(previous: ColumnFiltersState, status: string | undefined): ColumnFiltersState {
  const rest = previous.filter((filter) => filter.id !== 'status')
  return status ? [...rest, { id: 'status', value: status }] : rest
}

export default function InventoryCountList() {
  const { t } = useTranslation('inventory')
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const access = useAccess()
  const [createOpen, setCreateOpen] = useState(false)
  const { queryParams, ...tableState } = useDataTableQuery({ defaultPageSize: 25 })
  const list = useInventoryCountListState(queryParams)
  const createAction = useMemo(() => createInventoryCountCreateAction(t), [t])
  useActionParamOpen(ENTITY_ACTION_IDS.inventoryCountCreate, () => setCreateOpen(true))

  const today = viennaToday()
  const columns: ColumnDef<InventoryCount>[] = useMemo(
    () => [
      {
        accessorKey: 'countNumber',
        enableSorting: false,
        meta: { mobile: 'title' },
        header: t('inventoryCounts.list.columns.countNumber'),
        cell: ({ row }) => (
          <Link to={`/inventory-counts/${row.original.id}`} className="font-medium hover:underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center">
            {row.original.countNumber}
          </Link>
        ),
      },
      {
        accessorKey: 'description',
        enableSorting: false,
        meta: { mobile: 'subtitle' },
        header: t('inventoryCounts.list.columns.description'),
        cell: ({ row }) => row.original.description ?? '',
      },
      {
        accessorKey: 'scope',
        enableSorting: false,
        meta: { mobile: 'details' },
        header: t('inventoryCounts.list.columns.scope'),
        cell: ({ row }) => (
          <span>
            {t(`inventoryCounts.scope.${row.original.scope}`)}
            {row.original.rootLocationCode ? (
              <span className="block text-xs text-muted-foreground" data-testid="inventory-count-root-location">
                {row.original.rootLocationCode}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        accessorKey: 'status',
        enableSorting: false,
        meta: { mobile: 'status' },
        header: t('inventoryCounts.list.columns.status'),
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
      },
      {
        accessorKey: 'effectiveDate',
        enableSorting: false,
        meta: { filter: { type: 'dateRange', title: t('inventoryCounts.list.dateFilter') } },
        header: t('inventoryCounts.list.columns.effectiveDate'),
        cell: ({ row }) => {
          const overdue = overdueDays(row.original, today)
          return (
            <span>
              {formatIsoDateOnly(row.original.effectiveDate)}
              {overdue != null ? (
                <span className="block text-xs font-medium text-warning" data-testid="inventory-count-overdue">
                  {t('inventoryCounts.list.overdue', { count: overdue })}
                </span>
              ) : null}
            </span>
          )
        },
      },
      {
        id: 'progress',
        header: t('inventoryCounts.list.columns.progress'),
        enableSorting: false,
        cell: ({ row }) => t('inventoryCounts.progress', { counted: row.original.countedLineCount, total: row.original.lineCount }),
      },
    ],
    [t, today],
  )

  return (
    <>
      <div className={PAGE_HEADER_ROW}>
        <div className="min-w-0 max-sm:w-full">
          <h1 className="text-2xl font-semibold tracking-tight">{t('inventoryCounts.list.title')}</h1>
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
        data={list.rows}
        {...list.tableProps}
        toolbarFilters={
          <InventoryCountStatusFilter
            active={inventoryCountStatusFilter(queryParams)}
            onChange={(status) => tableState.setColumnFilters((previous) => withStatusFilter(previous, status))}
          />
        }
        saveViewTitle={t('inventoryCounts.list.saveViewTitle')}
        searchColumn="countNumber"
        searchPlaceholder={t('inventoryCounts.list.searchPlaceholder')}
        rowBehaviour={{
          onRowClick: (row) => navigate(`/inventory-counts/${row.id}`),
          onRowPrefetch: (row) => scheduleDetailPrefetch(queryClient, inventoryCountDetailQueryOptions(row.id)),
        }}
        {...tableState}
      />

      <InventoryCountCreateDialog open={createOpen} onOpenChange={setCreateOpen} />
    </>
  )
}
