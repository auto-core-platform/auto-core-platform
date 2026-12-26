import * as React from 'react'
import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { useInventoryListState } from '@/api/inventory-list'
import type { InventoryItem } from '@/api/types'
import { AddItemDialog } from '@/components/AddItemDialog'
import { DataTable } from '@/components/data-table/DataTable'
import { BulkPriceDialog, InventoryBulkActions } from '@/components/inventory/InventoryBulkActions'
import { useInventoryRowMove } from '@/components/inventory/useInventoryRowMove'
import { useInventoryRowLifecycle } from '@/components/inventory/useInventoryRowLifecycle'
import { InventoryPriceOperationsPanel } from '@/components/inventory/InventoryPriceOperationsPanel'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { canEditInventoryItems } from '@/features/actions/action-role-predicates'
import { useOpenInventoryLedger } from '@/features/inventory/inventory-list-return'
import { useActionAccess } from '@/features/actions/use-action-access'
import { DASHBOARD_WIDGET_SOURCE_INVENTORY } from '@/features/dashboard-widgets/sources'
import { InventoryBrandFilterChip } from './inventory-brand-filter'
import { InventoryLocationFilter } from './inventory-location-filter'
import { InventoryInactiveToggle, useShowInactiveParts } from './inventory-inactive-filter'
import { useInventoryColumns } from './inventory-list-columns'
import { useInfiniteListRefresh } from '@/hooks/useInfiniteListRefresh'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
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

    const brandFilter = queryParams.filters.find((f) => f.field === 'brand')?.value
    const showInactive = useShowInactiveParts()
    const list = useInventoryListState(queryParams, {
        search: queryParams.search ?? searchFromNameFilter,
        location: locationFilter,
        brand: brandFilter,
        includeInactive: showInactive.value ? 'true' : undefined,
    })
    const infiniteKey = 'infinite' in list.tableProps ? list.tableProps.infinite?.queryKey : undefined
    const { refresh: refreshList } = useInfiniteListRefresh(infiniteKey)
    const pending = useInventoryPendingCreate(list.rows, list.dataUpdatedAt, refreshList, list.episodeKey)
    const lifecycle = useInventoryRowLifecycle(access)
    const rowMove = useInventoryRowMove({ openLedger, queryClient, access, extraActions: lifecycle.rowActions })
    const columns = useInventoryColumns({ dismiss: pending.dismiss, edit: pending.edit })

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

            {rowMove.dialog}
            {lifecycle.dialog}

            <InventoryLocationFilter columnFilters={columnFilters} setColumnFilters={setColumnFilters} />
            <InventoryBrandFilterChip
                brand={brandFilter}
                onRemove={() => setColumnFilters((previous) => previous.filter((filter) => filter.id !== 'brand'))}
            />
            <InventoryInactiveToggle checked={showInactive.value} onChange={showInactive.set} />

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
                suggestionType="part"
                columnFilters={columnFilters}
                setColumnFilters={setColumnFilters}
                bulkActions={(selected, { clearSelection, selectOnly }) => (
                    <InventoryBulkActions items={selected} clearSelection={clearSelection} selectOnly={selectOnly} />
                )}
                rowBehaviour={rowMove.rowBehaviour}
                {...tableState}
            />
            </InventoryScannerScope>
        </>
    )
}
