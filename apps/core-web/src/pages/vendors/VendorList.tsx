import { useEffect, useMemo } from 'react'
import { type LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuthSession } from '@/api/auth-session'
import { useDeleteVendor, useVendors } from '@/api/vendors'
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
import { ENTITY_ACTION_IDS, toDataTableContextActions } from '@/features/actions/entity-action'
import { createVendorListActions } from '@/features/actions/purchasing-vendor-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionDialogParam } from '@/features/actions/use-action-dialog-param'
import { getErrorMessage } from '@/lib/error-utils'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { useVendorPendingCreate } from './useVendorPendingCreate'

function VendorNameCell({ vendor, onDismiss }: { vendor: Vendor; onDismiss: (localId: string) => void }) {
    const { t } = useTranslation('common')
    const failure = (vendor as PendingCreateRow<Vendor>).pendingFailure
    return (
        <div>
            <span className="inline-flex items-center gap-2 font-medium">
                {isDataTablePendingRow(vendor) ? <DataTablePendingIcon label={t('dataTable.loading.pendingRow')} /> : null}
                {vendor.name}
            </span>
            {failure ? <InteractionErrorMarker message={failure} onDismiss={() => onDismiss(vendor.id)} /> : null}
        </div>
    )
}

function useVendorColumns(
    onDismiss: (localId: string) => void,
    t: ReturnType<typeof useTranslation<'finance'>>['t'],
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
            accessorKey: 'supportedBrands',
            header: t('columns.supportedBrands'),
            enableSorting: false,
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
    ], [onDismiss, t])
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

function parseVendorListData(responseData: ReturnType<typeof useVendors>['data']): {
    data: Vendor[]
    pageCount: number
} {
    if (Array.isArray(responseData)) {
        return { data: responseData, pageCount: 1 }
    }
    return {
        data: responseData?.data ?? [],
        pageCount: responseData?.meta?.pageCount ?? 1,
    }
}

export default function VendorList() {
    const { t } = useTranslation('finance')
    useEffect(() => {
        void ensureNamespaceLoaded('finance')
    }, [])

    const navigate = useNavigate()
    const role = useAuthSession().data?.activeRole
    const listActions = useMemo(() => createVendorListActions(t), [t])
    const { queryParams, ...tableState } = useDataTableQuery({ defaultPageSize: 10 })
    const { data: responseData, isLoading, dataUpdatedAt } = useVendors(queryParams)
    const handleDelete = useVendorDelete(t)
    const { open: isDialogOpen, onOpenChange: setIsDialogOpen } = useActionDialogParam(ENTITY_ACTION_IDS.vendorCreate)

    const { data, pageCount } = parseVendorListData(responseData)
    const pending = useVendorPendingCreate(data, dataUpdatedAt)
    const columns = useVendorColumns(pending.dismiss, t)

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
                    role={role}
                    variant="default"
                    className="max-sm:min-h-11"
                />
            </div>

            <DataTable
                columns={columns}
                data={pending.rows}
                saveViewTitle={t('vendors.list.saveViewTitle')}
                dashboardSource={DASHBOARD_WIDGET_SOURCE_VENDORS}
                pageCount={pageCount}
                isLoading={isLoading && pending.rows.length === data.length}
                bypassSkeleton={pending.rows.length !== data.length}
                searchColumn="name"
                searchPlaceholder={t('vendors.list.searchPlaceholder')}
                rowBehaviour={{
                  onRowClick: (row) => navigate(`/vendors/${row.id}`),
                  getRowContextActions: (row) =>
                    toDataTableContextActions([listActions.remove], role, row, {
                      onDelete: handleDelete,
                    }),
                }}
                {...tableState}
            />

            <VendorDialog open={isDialogOpen} onOpenChange={setIsDialogOpen} onCreate={pending.submit} />
        </>
    )
}
