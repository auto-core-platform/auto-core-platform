import * as React from 'react'
import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { type LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import type { ColumnFiltersState } from '@tanstack/react-table'
import { inventoryItemDetailQueryOptions } from '@/api/inventory'
import { useInventoryListState } from '@/api/inventory-list'
import { useLocations } from '@/api/locations'
import type { InventoryItem } from '@/api/types'
import { AddItemDialog } from '@/components/AddItemDialog'
import { DataTable } from '@/components/data-table/DataTable'
import { BulkPriceDialog, InventoryBulkActions } from '@/components/inventory/InventoryBulkActions'
import { InventoryPriceOperationsPanel } from '@/components/inventory/InventoryPriceOperationsPanel'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { canEditInventoryItems, canOpenBackOfficeDetail } from '@/features/actions/action-role-predicates'
import { useOpenInventoryLedger } from '@/features/inventory/inventory-list-return'
import { useActionAccess } from '@/features/actions/use-action-access'
import { DASHBOARD_WIDGET_SOURCE_INVENTORY } from '@/features/dashboard-widgets/sources'
import { useInfiniteListRefresh } from '@/hooks/useInfiniteListRefresh'
import { scheduleDetailPrefetch } from '@/lib/intent-prefetch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import {
    InventoryDefaultLocationCell,
    InventoryDescriptionCell,
    InventoryLocationCell,
    InventoryPartCell,
    InventoryPriceCell,
    InventoryQuantityCell,
    InventoryStatusCell,
} from './inventory-list-cells'
import { useInventoryPendingCreate } from './useInventoryPendingCreate'
import { InventoryScannerScope } from './InventoryScannerScope'

export default function InventoryList() {
    const { t } = useTranslation('inventory')
    useEffect(() => {
        void ensureNamespaceLoaded('inventory')
    }, [])
    const openLedger = useOpenInventoryLedger()
    const access = useActionAccess()
    const queryClient = useQueryClient()
    const { queryParams, columnFilters, setColumnFilters, ...tableState } = useDataTableQuery({ defaultPageSize: 10 })

    const searchFromNameFilter = queryParams.filters.find((f) => f.field === 'name')?.value
    const locationFilter = queryParams.filters.find((f) => f.field === 'location')?.value

    const list = useInventoryListState(queryParams, {
        search: queryParams.search ?? searchFromNameFilter,
        location: locationFilter,
    })
    const infiniteKey = 'infinite' in list.tableProps ? list.tableProps.infinite?.queryKey : undefined
    const { refresh: refreshList } = useInfiniteListRefresh(infiniteKey)
    const pending = useInventoryPendingCreate(list.rows, list.dataUpdatedAt, refreshList)
    const { data: locations } = useLocations()

    const warehouseLocations = React.useMemo(
        () => (locations ?? []).filter((location) => location.type === 'warehouse'),
        [locations],
    )

    const locationFilterValue = columnFilters.find((filter) => filter.id === 'location')?.value as
        | string
        | undefined

    const handleLocationFilter = (value: string) => {
        setColumnFilters((previous: ColumnFiltersState) => {
            const without = previous.filter((filter) => filter.id !== 'location')
            if (value === '_all') return without
            return [...without, { id: 'location', value }]
        })
    }

    const columns: ColumnDef<InventoryItem>[] = [
        {
            accessorKey: 'status',
            enableSorting: false,
            meta: { label: t('partsList.columns.status'), mobile: 'status' },
            header: ({ column }) => <DataTableColumnHeader column={column} title={t('partsList.columns.status')} />,
            cell: ({ row }) => <InventoryStatusCell item={row.original} />,
        },
        {
            // Derived stock sum: not a cursor/server sort field, so sorting is deliberately off.
            accessorKey: 'quantity_available',
            enableSorting: false,
            meta: { label: t('partsList.columns.available'), mobile: 'details', numeric: true },
            header: ({ column }) => <DataTableColumnHeader column={column} title={t('partsList.columns.available')} />,
            cell: ({ row }) => <InventoryQuantityCell item={row.original} />,
        },
        {
            accessorKey: 'sku',
            meta: { label: t('partsList.columns.part'), mobile: 'title' },
            header: ({ column }) => <DataTableColumnHeader column={column} title={t('partsList.columns.part')} />,
            cell: ({ row }) => <InventoryPartCell item={row.original} />,
        },
        {
            accessorKey: 'name',
            meta: { label: t('partsList.columns.description'), mobile: 'subtitle' },
            header: ({ column }) => <DataTableColumnHeader column={column} title={t('partsList.columns.description')} />,
            cell: ({ row }) => <InventoryDescriptionCell item={row.original} onDismiss={pending.dismiss} onEdit={pending.edit} />,
        },
        {
            accessorKey: 'warehouse_location',
            enableSorting: false,
            meta: { label: t('partsList.columns.storageLocation') },
            header: ({ column }) => <DataTableColumnHeader column={column} title={t('partsList.columns.storageLocation')} />,
            cell: ({ row }) => <InventoryLocationCell item={row.original} />,
        },
        {
            accessorKey: 'default_location',
            enableSorting: false,
            meta: { label: t('partsList.columns.defaultLocation') },
            header: ({ column }) => <DataTableColumnHeader column={column} title={t('partsList.columns.defaultLocation')} />,
            cell: ({ row }) => <InventoryDefaultLocationCell item={row.original} />,
        },
        {
            accessorKey: 'price',
            meta: { label: t('partsList.columns.price'), mobile: 'trailing', numeric: true },
            header: ({ column }) => <DataTableColumnHeader column={column} title={t('partsList.columns.price')} />,
            cell: ({ row }) => <InventoryPriceCell item={row.original} />,
        },
    ]

    const [rePreviewItem, setRePreviewItem] = React.useState<Pick<InventoryItem, 'id' | 'sku' | 'name'> | null>(null)
    const [rePreviewOpenings, setRePreviewOpenings] = React.useState(0)

    return (
        <>
            <div className={PAGE_HEADER_ROW}>
                <div className="min-w-0 max-sm:w-full">
                    <h1 className="text-2xl font-semibold tracking-tight">{t('partsList.title')}</h1>
                </div>
                <AddItemDialog onCreate={pending.submit} draft={pending.draft} onDraftConsumed={pending.clearDraft} />
            </div>

            <InventoryPriceOperationsPanel
                enabled={canEditInventoryItems(access)}
                onNewPreview={(target) => {
                    setRePreviewItem(target)
                    setRePreviewOpenings((count) => count + 1)
                }}
            />

            {rePreviewItem ? (
                <BulkPriceDialog
                    key={`repreview-${rePreviewOpenings}`}
                    items={[rePreviewItem]}
                    open={Boolean(rePreviewItem)}
                    onOpenChange={(open) => {
                        if (!open) setRePreviewItem(null)
                    }}
                    onDone={() => setRePreviewItem(null)}
                    onPartial={() => undefined}
                />
            ) : null}

            <div className="mb-4 flex items-center gap-2">
                <Select value={locationFilterValue ?? '_all'} onValueChange={handleLocationFilter}>
                    <SelectTrigger className="h-8 w-[260px]" aria-label={t('partsList.locationAria')}>
                        <SelectValue placeholder={t('partsList.allLocations')} />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="_all">{t('partsList.allLocations')}</SelectItem>
                        {warehouseLocations.map((location) => (
                            <SelectItem key={location.id} value={location.id}>
                                {location.name}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </div>

            <InventoryScannerScope list={list} columnFilters={columnFilters} queryParams={queryParams} onOpen={openLedger}>
            <DataTable
                columns={columns}
                data={pending.rows}
                saveViewTitle={t('partsList.saveViewTitle')}
                dashboardSource={DASHBOARD_WIDGET_SOURCE_INVENTORY}
                {...list.tableProps}
                isLoading={Boolean(list.tableProps.isLoading) && pending.rows.length === list.rows.length}
                bypassSkeleton={pending.rows.length !== list.rows.length}
                searchColumn="name"
                searchPlaceholder={t('partsList.searchPlaceholder')}
                columnFilters={columnFilters}
                setColumnFilters={setColumnFilters}
                bulkActions={(selected, { clearSelection, selectOnly }) => (
                    <InventoryBulkActions items={selected} clearSelection={clearSelection} selectOnly={selectOnly} />
                )}
                rowBehaviour={{
                  onRowClick: openLedger,
                  onRowPrefetch: (item) => {
                    if (!canOpenBackOfficeDetail(access)) return
                    scheduleDetailPrefetch(queryClient, inventoryItemDetailQueryOptions(item.id))
                  },
                }}
                {...tableState}
            />
            </InventoryScannerScope>
        </>
    )
}
