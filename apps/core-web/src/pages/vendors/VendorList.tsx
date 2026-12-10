import { useMemo } from 'react'
import { type LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { useTranslation } from 'react-i18next'
import { useDeleteVendor } from '@/api/vendors'
import { useVendorPayablesByVendor, type VendorPayablesRow } from '@/api/vendor-payables'
import { formatCurrency } from '@/lib/utils'
import { useBrands } from '@/api/brands'
import { VENDOR_BRAND_FILTER_FIELD, useVendorListState } from '@/api/vendor-list'
import { VendorDialog } from './VendorDialog'
import { Badge } from '@/components/ui/badge'
import { DataTablePendingIcon, InteractionErrorMarker, isDataTablePendingRow } from '@/components/data-table/data-table-states'
import type { PendingCreateRow } from '@/features/interaction/use-list-pending-create'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import type { Vendor } from '@/api/types'
import { toast } from 'sonner'
import { DASHBOARD_WIDGET_SOURCE_VENDORS } from '@/features/dashboard-widgets/sources'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { createVendorListActions } from '@/features/actions/purchasing-vendor-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useFinanceRemovableList } from '@/features/actions/use-finance-removable-list'
import { useActionDialogParam } from '@/features/actions/use-action-dialog-param'
import { getErrorMessage } from '@/lib/error-utils'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { useVendorPendingCreate } from './useVendorPendingCreate'
import { ExistingVendorLink, parseAccountNumberTaken } from './vendor-duplicate'

function VendorNameCell({ vendor, onDismiss }: { vendor: Vendor; onDismiss: (localId: string) => void }) {
    const { t } = useTranslation('common')
    const { pendingFailure: failure, pendingError } = vendor as PendingCreateRow<Vendor>
    const existing = parseAccountNumberTaken(pendingError)
    return (
        <div>
            <span className="inline-flex items-center gap-2 font-medium">
                {isDataTablePendingRow(vendor) ? <DataTablePendingIcon label={t('dataTable.loading.pendingRow')} /> : null}
                {vendor.name}
            </span>
            {failure ? (
                <InteractionErrorMarker message={failure} onDismiss={() => onDismiss(vendor.id)}>
                    {existing ? <ExistingVendorLink vendorId={existing.id} /> : null}
                </InteractionErrorMarker>
            ) : null}
        </div>
    )
}

type PayablesByVendor = Map<string, VendorPayablesRow> | undefined

function payablesCell(vendor: Vendor, payables: PayablesByVendor, field: 'open_amount' | 'overdue_amount') {
    if (isDataTablePendingRow(vendor) || !payables) return null
    return formatCurrency(Number(payables.get(vendor.id)?.[field] ?? 0))
}

function useVendorColumns(
    onDismiss: (localId: string) => void,
    t: ReturnType<typeof useTranslation<'finance'>>['t'],
    payables: PayablesByVendor,
    brandOptions: { value: string; label: string }[],
): ColumnDef<Vendor>[] {
    return useMemo(() => [
        {
            accessorKey: 'name',
            header: ({ column }) => <DataTableColumnHeader column={column} title={t('columns.name')} />,
            cell: ({ row }) => <VendorNameCell vendor={row.original} onDismiss={onDismiss} />,
        },
        {
            accessorKey: 'email',
            header: ({ column }) => <DataTableColumnHeader column={column} title={t('columns.email')} />,
        },
        {
            accessorKey: 'account_number',
            header: ({ column }) => <DataTableColumnHeader column={column} title={t('columns.accountNumber')} />,
            cell: ({ row }) => (isDataTablePendingRow(row.original) ? null : row.original.account_number),
        },
        {
            accessorKey: VENDOR_BRAND_FILTER_FIELD,
            header: t('columns.supportedBrands'),
            enableSorting: false,
            meta: { filter: { type: 'faceted', title: t('vendors.list.brandFilter'), options: brandOptions } },
            cell: ({ row }) => isDataTablePendingRow(row.original) ? null : (
                <div className="flex flex-wrap gap-1">
                    {row.original.supportedBrands?.map((brand) => (
                        <Badge key={brand.id} variant="outline">
                            {brand.name}
                        </Badge>
                    ))}
                </div>
            ),
        },
        {
            id: 'openAmount',
            header: t('columns.openAmount'),
            enableSorting: false,
            cell: ({ row }) => payablesCell(row.original, payables, 'open_amount'),
        },
        {
            id: 'overdueAmount',
            header: t('columns.overdueAmount'),
            enableSorting: false,
            cell: ({ row }) => payablesCell(row.original, payables, 'overdue_amount'),
        },
    ], [onDismiss, t, payables, brandOptions])
}

function useVendorDelete(t: ReturnType<typeof useTranslation<'finance'>>['t']) {
    const deleteMutation = useDeleteVendor()
    return async (id: string) => {
        try {
            await deleteMutation.mutateAsync(id)
            toast.success(t('vendors.list.deleted'))
        } catch (error: unknown) {
            toast.error(getErrorMessage(error, t('vendors.list.deleteFailed')))
        }
    }
}

export default function VendorList() {
    const { t, access, listActions, rowBehaviourFor } = useFinanceRemovableList(createVendorListActions, '/vendors')
    const { queryParams, ...tableState } = useDataTableQuery({ defaultPageSize: 10 })
    const list = useVendorListState(queryParams)
    const handleDelete = useVendorDelete(t)
    const { open: isDialogOpen, onOpenChange: setIsDialogOpen } = useActionDialogParam(ENTITY_ACTION_IDS.vendorCreate)

    const data = list.vendors
    const pending = useVendorPendingCreate(data, list.dataUpdatedAt)
    const hasPendingRows = pending.rows.length !== data.length
    const { data: payables } = useVendorPayablesByVendor()
    const brands = useBrands()
    const brandOptions = useMemo(
        () => (brands.data ?? []).map((brand) => ({ value: String(brand.id), label: brand.name })),
        [brands.data],
    )
    const columns = useVendorColumns(pending.dismiss, t, payables, brandOptions)

    return (
        <>
            <div className={PAGE_HEADER_ROW}>
                <div className="min-w-0 max-sm:w-full">
                    <h1 className="text-2xl font-semibold tracking-tight">{t('vendors.list.title')}</h1>
                </div>
                <RegistryActionButton
                    action={listActions.create}
                    record={{}}
                    runContext={{ onOpenCreate: () => setIsDialogOpen(true) }}
                    access={access}
                    variant="default"
                    className="max-sm:min-h-11"
                />
            </div>

            <DataTable
                columns={columns}
                data={pending.rows}
                saveViewTitle={t('vendors.list.saveViewTitle')}
                dashboardSource={DASHBOARD_WIDGET_SOURCE_VENDORS}
                {...list.tableProps}
                isLoading={list.tableProps.isLoading && !hasPendingRows}
                bypassSkeleton={hasPendingRows}
                searchColumn="name"
                searchPlaceholder={t('vendors.list.searchPlaceholder')}
                rowBehaviour={rowBehaviourFor({ onDelete: handleDelete })}
                {...tableState}
            />

            <VendorDialog open={isDialogOpen} onOpenChange={setIsDialogOpen} onCreate={pending.submit} />
        </>
    )
}
