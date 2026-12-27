import { useTranslation } from 'react-i18next'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import type { InventoryItem } from '@/api/types'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import {
    InventoryDefaultLocationCell,
    InventoryDescriptionCell,
    InventoryLocationCell,
    InventoryOnOrderCell,
    InventoryPartCell,
    InventoryPriceCell,
    InventoryQuantityCell,
    InventoryStatusCell,
} from './inventory-list-cells'

export function useInventoryColumns(actions: { dismiss: (localId: string) => void; edit: (localId: string) => void }): ColumnDef<InventoryItem>[] {
    const { t } = useTranslation('inventory')
    return [
        {
            accessorKey: 'status',
            enableSorting: false,
            meta: { label: t('partsList.columns.status'), mobile: 'status', hideOnTablet: true },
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
            // Derived from open orders and shipped transfers: not a server sort field.
            // The empty value hides the labelled phone field for articles with nothing on order.
            id: 'quantity_on_order',
            accessorFn: (item) => item.quantity_on_order || '',
            enableSorting: false,
            meta: { label: t('partsList.columns.onOrder'), mobile: 'additional' },
            header: t('partsList.columns.onOrder'),
            cell: ({ row }) => <InventoryOnOrderCell item={row.original} />,
        },
        {
            accessorKey: 'sku',
            meta: { label: t('partsList.columns.part'), mobile: 'title' },
            header: ({ column }) => <DataTableColumnHeader column={column} title={t('partsList.columns.part')} compact />,
            cell: ({ row, table }) => (
                <InventoryPartCell item={row.original} locationColumnShown={table.getColumn('warehouse_location')?.getIsVisible()} />
            ),
        },
        {
            accessorKey: 'name',
            meta: { label: t('partsList.columns.description'), mobile: 'subtitle' },
            header: ({ column }) => <DataTableColumnHeader column={column} title={t('partsList.columns.description')} compact />,
            cell: ({ row, table }) => (
                <InventoryDescriptionCell
                    item={row.original}
                    onDismiss={actions.dismiss}
                    onEdit={actions.edit}
                    statusColumnShown={table.getColumn('status')?.getIsVisible()}
                />
            ),
        },
        {
            accessorKey: 'warehouse_location',
            enableSorting: false,
            meta: { label: t('partsList.columns.storageLocation'), hideOnTablet: true },
            header: ({ column }) => <DataTableColumnHeader column={column} title={t('partsList.columns.storageLocation')} />,
            cell: ({ row }) => <InventoryLocationCell item={row.original} />,
        },
        {
            accessorKey: 'default_location',
            enableSorting: false,
            meta: { label: t('partsList.columns.defaultLocation'), hideOnTablet: true },
            header: ({ column }) => <DataTableColumnHeader column={column} title={t('partsList.columns.defaultLocation')} />,
            cell: ({ row }) => <InventoryDefaultLocationCell item={row.original} />,
        },
        {
            accessorKey: 'price',
            meta: { label: t('partsList.columns.price'), mobile: 'trailing', numeric: true },
            header: ({ column }) => <DataTableColumnHeader column={column} title={t('partsList.columns.price')} compact />,
            cell: ({ row }) => <InventoryPriceCell item={row.original} />,
        },
    ]
}
