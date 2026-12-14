import type { ComponentProps } from 'react'
import type { VehicleListApiRow } from '@/api/vehicles'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { EmptyValue, ValueOrDash } from '@/components/ui/empty-value'
import { useActionAccess } from '@/features/actions/use-action-access'
import { useActionDialogParam } from '@/features/actions/use-action-dialog-param'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createVehiclePageActions } from '@/features/actions/customer-vehicle-page-actions'
import { useRecordActionNavigation } from '@/features/actions/use-record-action-navigation'
import { useEffect, useMemo } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { CarFront } from 'lucide-react'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import {
  DataTablePendingIcon,
  isDataTablePendingRow,
} from '@/components/data-table/data-table-states'
import { useVehicleListState } from '@/api/vehicle-list'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { DASHBOARD_WIDGET_SOURCE_VEHICLES } from '@/features/dashboard-widgets/sources'
import { VehicleDialog } from '@/components/vehicles/VehicleDialog'
import { CustomFieldListFilters } from '@/components/custom-fields/CustomFieldListFilters'
import { useCustomFieldList } from '@/components/custom-fields/use-custom-field-list'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { MAX_VEHICLE_LIST_PAGE_SIZE, VEHICLE_LIST_PAGE_SIZE_OPTIONS } from '@/lib/list-page-size'
import type { VehicleListRow } from '@/features/actions/vehicle-row-actions'
import { VehiclePeekSheet } from '@/features/peek/VehiclePeekSheet'
import { usePeekSearchParam } from '@/features/peek/use-peek-search-param'
import type { PendingCreateRow } from '@/features/interaction/use-list-pending-create'
import { useVehiclePendingCreate } from './useVehiclePendingCreate'
import { VehicleNameCell } from './vehicle-list-cells'
import { useVehicleListRowBehaviour } from './useVehicleListRowBehaviour'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { Badge } from '@/components/ui/badge'
import { canOpenVehicleStock } from '@/features/actions/action-role-predicates'
import { useAccess } from '@/access/use-access'
import { VehicleKindFilter } from './VehicleKindFilter'
import { useVehicleKind } from './useVehicleKind'

type VehicleRow = VehicleListRow & {
  year: number
  vin: string
  plate: string
  customer: string
  isStock: boolean
  custom_fields?: Record<string, unknown>
}

const STOCK_INVENTORY_ROLES: readonly string[] = ['USED', 'NEW', 'DEMO']

function isStockRole(role?: string | null) {
  return role != null && STOCK_INVENTORY_ROLES.includes(role)
}

function getCustomerLabel(
  customer?: {
    type: 'PRIVATE' | 'COMPANY'
    first_name: string
    last_name: string
    company_name?: string
  } | null,
) {
  if (!customer) return ''
  if (customer.type === 'COMPANY' && customer.company_name) return customer.company_name
  return `${customer.first_name} ${customer.last_name}`.trim()
}

/** A vehicle as a list row; also used for the just-created vehicle pinned on top until the list holds it. */
function toVehicleRow(vehicle: VehicleListApiRow): VehicleRow {
  return {
    id: vehicle.id,
    vehicle: `${vehicle.make} ${vehicle.model}`,
    year: vehicle.year,
    vin: vehicle.vin ?? '',
    plate: vehicle.plate ?? '',
    customer: getCustomerLabel(vehicle.customer),
    isStock: isStockRole(vehicle.inventory_role),
    custom_fields: vehicle.custom_fields,
  }
}

function StockBadge({ id, vehicle, linked, t }: { id: string; vehicle: string; linked: boolean; t: TFunction<'vehicles'> }) {
  const badge = <Badge variant="secondary">{t('list.stockBadge')}</Badge>
  if (!linked) return badge
  return (
    <Link
      to={`/vehicle-stock/${id}`}
      aria-label={t('list.stockBadgeAria', { vehicle })}
      className="inline-flex rounded-md hover:underline max-sm:min-h-11 max-sm:items-center"
    >
      {badge}
    </Link>
  )
}

function useVehicleListColumns(
  t: TFunction<'vehicles'>,
  tCommon: TFunction<'common'>,
  canSortCustomer: boolean,
  canOpenStock: boolean,
  customColumns: ColumnDef<VehicleRow>[],
  dismissPending: (id: string) => void,
  editPending: (id: string) => void,
) {
  return useMemo<ColumnDef<VehicleRow>[]>(
    () => [
      {
        id: 'icon',
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title="" className="w-[50px]" />
        ),
        cell: ({ row }) => (
          <div className="w-[50px]">
            {isDataTablePendingRow(row.original) ? (
              <DataTablePendingIcon label={tCommon('dataTable.loading.pendingRow')} />
            ) : (
              <CarFront className="h-4 w-4 text-muted-foreground" />
            )}
          </div>
        ),
        enableSorting: false,
        enableHiding: false,
      },
      {
        accessorKey: 'vehicle',
        meta: { rowLink: true, mobile: 'title' },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('list.columns.makeModel')} />
        ),
        cell: ({ row }) => (
          <VehicleNameCell row={row.original as PendingCreateRow<VehicleRow>} onDismiss={dismissPending} onEdit={editPending} />
        ),
      },
      {
        accessorKey: 'year',
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('list.columns.year')} />
        ),
        cell: ({ row }) => (row.original.year > 0 ? row.original.year : ''),
      },
      {
        accessorKey: 'vin',
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('list.columns.vin')} />
        ),
        cell: ({ row }) => (row.original.vin ? <span className="text-xs">{row.original.vin}</span> : <EmptyValue />),
      },
      {
        accessorKey: 'plate',
        meta: { mobile: 'trailing' },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('list.columns.plate')} />
        ),
        cell: ({ row }) => <ValueOrDash value={row.original.plate} />,
      },
      {
        accessorKey: 'customer',
        enableSorting: canSortCustomer,
        meta: { mobile: 'subtitle' },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('list.columns.customer')} />
        ),
        cell: ({ row }) =>
          row.original.isStock ? (
            <StockBadge id={row.original.id} vehicle={row.original.vehicle} linked={canOpenStock} t={t} />
          ) : (
            <ValueOrDash value={row.original.customer} />
          ),
      },
      ...customColumns,
    ],
    [canSortCustomer, canOpenStock, customColumns, dismissPending, editPending, t, tCommon],
  )
}

function VehicleListCreate({ onCreate }: Pick<ComponentProps<typeof VehicleDialog>, 'onCreate'>) {
  const { t } = useTranslation('vehicles')
  const actions = createVehiclePageActions(t)
  const actionNavigation = useRecordActionNavigation()
  const { open: createDialogOpen, onOpenChange: setCreateDialogOpen } = useActionDialogParam(ENTITY_ACTION_IDS.vehicleCreate)
  const access = useActionAccess()

  return (
    <>
      <div className={PAGE_HEADER_ROW}>
        <div className="min-w-0 max-sm:w-full">
          <h1 className="text-2xl font-semibold tracking-tight">{t('list.title')}</h1>
        </div>
        <RegistryActionButton variant="default" action={actions.create} record={{ id: '' }} runContext={actionNavigation} access={access} />
      </div>

      <VehicleDialog open={createDialogOpen} onOpenChange={setCreateDialogOpen} onCreate={onCreate} />
    </>
  )
}

export default function VehicleList() {
  const { t } = useTranslation('vehicles')
  const { t: tCommon } = useTranslation('common')
  useEffect(() => {
    void ensureNamespaceLoaded('vehicles')
  }, [])
  const navigate = useNavigate()
  const { queryParams, ...tableState } = useDataTableQuery({ defaultPageSize: 10, maxPageSize: MAX_VEHICLE_LIST_PAGE_SIZE })
  const customFields = useCustomFieldList<VehicleRow>('VEHICLE')
  const { kind, setKind } = useVehicleKind()
  const list = useVehicleListState(queryParams, customFields.params, kind)
  const canOpenStock = canOpenVehicleStock(useAccess())
  const canSortCustomer = customFields.filters.size === 0

  const rows = useMemo<VehicleRow[]>(() => list.vehicles.map(toVehicleRow), [list.vehicles])

  const pending = useVehiclePendingCreate(list, rows, toVehicleRow)

  const dismissPending = pending.dismiss
  const peek = usePeekSearchParam()
  const rowBehaviour = useVehicleListRowBehaviour(t, navigate, peek.openPeek, rows)

  const columns = useVehicleListColumns(t, tCommon, canSortCustomer, canOpenStock, customFields.columns, dismissPending, pending.edit)

  return (
    <>
      <VehicleListCreate onCreate={pending.submit} />
      <VehicleDialog
        open={pending.draft !== null}
        onOpenChange={(next) => !next && pending.clearDraft()}
        draft={pending.draft ?? undefined}
        onCreate={pending.submit}
      />

      <DataTable
        columns={columns}
        data={pending.rows}
        saveViewTitle={t('list.saveViewTitle')}
        dashboardSource={DASHBOARD_WIDGET_SOURCE_VEHICLES}
        enableMobileCsvExport={customFields.definitions.length > 0}
        toolbarFilters={
          <>
            <VehicleKindFilter value={kind} onChange={setKind} />
            <CustomFieldListFilters definitions={customFields.definitions} filters={customFields.filters} onApply={customFields.apply} />
          </>
        }
        {...list.tableProps}
        pageSizeOptions={VEHICLE_LIST_PAGE_SIZE_OPTIONS}
        searchPlaceholder={t('list.searchPlaceholder')}
        suggestionType="vehicle"
        rowBehaviour={rowBehaviour}
        {...tableState}
      />
      <VehiclePeekSheet
        peekId={peek.peekId}
        isPeekOpen={peek.isPeekOpen}
        closePeek={peek.closePeek}
      />
    </>
  )
}
