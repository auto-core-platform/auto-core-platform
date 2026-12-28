import { useMemo } from 'react'
import { type LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { useTranslation } from 'react-i18next'
import { ListSiteScopeNote } from '@/features/site-scope/SiteScopeNote'
import { useDeleteVendor, useUpdateVendor } from '@/api/vendors'
import { useVendorPayablesByVendor, type VendorPayablesRow } from '@/api/vendor-payables'
import { formatCurrency } from '@/lib/utils'
import { normalizeApiError } from '@/api/api-error'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { useBrands } from '@/api/brands'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { VENDOR_BRAND_FILTER_FIELD, useVendorListState } from '@/api/vendor-list'
import { vendorDeleteErrorMessage } from './vendor-delete-error'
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
import { InactiveVendorMatches } from './InactiveVendorMatches'
import { useShowInactive } from './use-show-inactive'
import { useVendorPendingCreate } from './useVendorPendingCreate'
import { VendorSearchMatchLine } from './VendorSearchMatchLine'
import { ExistingVendorLink, parseAccountNumberTaken } from './vendor-duplicate'

function VendorNameCell({ vendor, onDismiss, onEdit }: { vendor: Vendor; onDismiss: (localId: string) => void; onEdit: (localId: string) => void }) {
    const { t } = useTranslation('common')
    const { t: tf } = useTranslation('finance')
    const { pendingFailure: failure, pendingError } = vendor as PendingCreateRow<Vendor>
    const existing = parseAccountNumberTaken(pendingError)
    return (
        <div>
            <span className="inline-flex items-center gap-2 font-medium">
                {isDataTablePendingRow(vendor) ? <DataTablePendingIcon label={t('dataTable.loading.pendingRow')} /> : null}
                {vendor.name}
                {vendor.is_active === false ? <Badge variant="outline">{tf('vendors.list.statusInactive')}</Badge> : null}
            </span>
            <VendorSearchMatchLine match={vendor.search_match} />
            {failure ? (
                <InteractionErrorMarker
                    message={failure}
                    action={{ label: t('dataTable.loading.edit'), onClick: () => onEdit(vendor.id) }}
                    onDismiss={() => onDismiss(vendor.id)}
                >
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
    onEdit: (localId: string) => void,
    t: ReturnType<typeof useTranslation<'finance'>>['t'],
    payables: PayablesByVendor,
    brandOptions: { value: string; label: string }[],
): ColumnDef<Vendor>[] {
    return useMemo(() => [
        {
            accessorKey: 'name',
            header: ({ column }) => <DataTableColumnHeader column={column} title={t('columns.name')} />,
            cell: ({ row }) => <VendorNameCell vendor={row.original} onDismiss={onDismiss} onEdit={onEdit} />,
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
            meta: { mobile: 'additional' },
            header: t('columns.openAmount'),
            enableSorting: false,
            cell: ({ row }) => payablesCell(row.original, payables, 'open_amount'),
        },
        {
            id: 'overdueAmount',
            meta: { mobile: 'additional' },
            header: t('columns.overdueAmount'),
            enableSorting: false,
            cell: ({ row }) => payablesCell(row.original, payables, 'overdue_amount'),
        },
    ], [onDismiss, onEdit, t, payables, brandOptions])
}

/** Delete; when linked records block it, the toast offers to deactivate the vendor instead (AUT-1835). */
function useVendorDelete(t: ReturnType<typeof useTranslation<'finance'>>['t']) {
    const deleteMutation = useDeleteVendor()
    const updateMutation = useUpdateVendor()
    const deactivate = async (id: string) => {
        try {
            await updateMutation.mutateAsync({ id, data: { isActive: false } })
            toast.success(t('vendors.list.deactivated'))
        } catch (error: unknown) {
            toast.error(getErrorMessage(error, t('vendors.list.deactivateFailed')))
        }
    }
    return async (id: string) => {
        try {
            await deleteMutation.mutateAsync(id)
            toast.success(t('vendors.list.deleted'))
        } catch (error: unknown) {
            const message = vendorDeleteErrorMessage(error, t)
            if (normalizeApiError(error)?.code === 'VENDOR_HAS_LINKED_RECORDS') {
                toast.error(message, {
                    action: { label: t('vendors.list.deactivateInstead'), onClick: () => void deactivate(id) },
                })
                return
            }
            toast.error(message)
        }
    }
}

function ShowInactiveFilter({ checked, onChange, label }: { checked: boolean; onChange: (next: boolean) => void; label: string }) {
    return (
        <div className="flex min-h-11 items-center gap-2 md:min-h-8">
            <Checkbox id="vendors-show-inactive" checked={checked} onCheckedChange={(next) => onChange(next === true)} />
            <Label htmlFor="vendors-show-inactive" className="whitespace-nowrap">
                {label}
            </Label>
        </div>
    )
}

export default function VendorList() {
    const { t, access, listActions, rowBehaviourFor } = useFinanceRemovableList(createVendorListActions, '/vendors')
    const { queryParams, ...tableState } = useDataTableQuery({ defaultPageSize: 10 })
    const [showInactive, setShowInactive] = useShowInactive()
    const list = useVendorListState(queryParams, showInactive)
    const handleDelete = useVendorDelete(t)
    const { open: isDialogOpen, onOpenChange: setIsDialogOpen } = useActionDialogParam(ENTITY_ACTION_IDS.vendorCreate)

    const data = list.vendors
    const pending = useVendorPendingCreate(data, list.dataUpdatedAt)
    const hasPendingRows = pending.rows.length !== data.length
    const { data: payables, error: payablesError } = useVendorPayablesByVendor()
    // ACCOUNTING holds no brand.read (AUT-2138): no brand request, the brand filter stays empty.
    const brands = useBrands(undefined, { enabled: can(useAccess(), 'brand.read') })
    const brandOptions = useMemo(
        () => (brands.data ?? []).map((brand) => ({ value: String(brand.id), label: brand.name })),
        [brands.data],
    )
    const columns = useVendorColumns(pending.dismiss, pending.edit, t, payables, brandOptions)

    return (
        <>
            <div className={PAGE_HEADER_ROW}>
                <div className="min-w-0 max-sm:w-full">
                    <h1 className="text-2xl font-semibold tracking-tight">{t('vendors.list.title')}</h1>
                    <ListSiteScopeNote />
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
            {payablesError && (
                <p role="alert" className="text-sm text-destructive" data-testid="vendor-list-payables-error">
                    {getErrorMessage(payablesError)}
                </p>
            )}

            <InactiveVendorMatches query={queryParams} includeInactive={showInactive} onShow={() => setShowInactive(true)} />

            <DataTable
                columns={columns}
                data={pending.rows}
                saveViewTitle={t('vendors.list.saveViewTitle')}
                dashboardSource={DASHBOARD_WIDGET_SOURCE_VENDORS}
                {...list.tableProps}
                isLoading={list.tableProps.isLoading && !hasPendingRows}
                bypassSkeleton={hasPendingRows}
                toolbarFilters={
                    <ShowInactiveFilter checked={showInactive} onChange={setShowInactive} label={t('vendors.list.showInactive')} />
                }
                searchColumn="name"
                searchPlaceholder={t('vendors.list.searchPlaceholder')}
                suggestionType="vendor"
                rowBehaviour={rowBehaviourFor({ onDelete: handleDelete })}
                {...tableState}
            />

            <VendorDialog
                open={isDialogOpen}
                onOpenChange={setIsDialogOpen}
                onCreate={pending.submit}
                draft={pending.draft}
                onDraftConsumed={pending.clearDraft}
            />
        </>
    )
}
