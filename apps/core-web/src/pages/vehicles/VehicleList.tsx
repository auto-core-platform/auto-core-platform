import type { ComponentProps } from 'react'
import { ListSiteScopeNote } from '@/features/site-scope/SiteScopeNote'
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
import { useVehicleListState } from '@/api/vehicle-list'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { DASHBOARD_WIDGET_SOURCE_VEHICLES } from '@/features/dashboard-widgets/sources'
import { VehicleKindBadges } from '@/components/vehicles/VehicleKindBadges'
import { VehicleDialog } from '@/components/vehicles/VehicleDialog'
import { CustomFieldListFilters } from '@/components/custom-fields/CustomFieldListFilters'
import { useCustomFieldList } from '@/components/custom-fields/use-custom-field-list'
import { listEmptyState } from '@/components/custom-fields/custom-filter-empty-state'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { MAX_VEHICLE_LIST_PAGE_SIZE, VEHICLE_LIST_PAGE_SIZE_OPTIONS } from '@/lib/list-page-size'
import type { VehicleListRow } from '@/features/actions/vehicle-row-actions'
import { VehiclePeekSheet } from '@/features/peek/VehiclePeekSheet'
import { usePeekSearchParam } from '@/features/peek/use-peek-search-param'
import { useIsMobile } from '@/hooks/use-mobile'
import { vehiclePlateLabel } from './vehicle-plate-label'
import { useVehicleCreated } from './useVehicleCreated'
import { useVehicleListRowBehaviour } from './useVehicleListRowBehaviour'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { Badge } from '@/components/ui/badge'
import { canOpenVehicleStock } from '@/features/actions/action-role-predicates'
import { useAccess } from '@/access/use-access'
import { VehicleKindFilter } from './VehicleKindFilter'
import { useVehicleKind } from './useVehicleKind'
import { DEFAULT_VEHICLE_KIND } from '@/lib/vehicle-kind'
import type { VehicleKind } from '@/api/vehicles'

type VehicleRow = VehicleListRow & {
  year: number
  vin: string
  plate: string
  customer: string
  isStock: boolean
  vehicle_type?: string | null
  fuel_type?: string | null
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
    vehicle_type: vehicle.vehicle_type,
    fuel_type: vehicle.fuel_type,
    custom_fields: vehicle.custom_fields,
  }
}

const VIN_CARD_TAIL = 6

/** Phone card line under the customer: Baujahr and the last 6 FIN characters. Inside the subtitle so a tap on it opens the row. */
function VehicleCardMeta({ year, vin, t }: { year: number; vin: string; t: TFunction<'vehicles'> }) {
  if (year <= 0 && !vin) return null
  return (
    <div className="mt-0.5 text-xs md:hidden" data-csv-skip>
      {year > 0 ? <span>{t('list.columns.year')} {year}</span> : null}
      {year > 0 && vin ? ' · ' : null}
      {vin ? <span>{t('list.columns.vin')} <span data-testid="vehicle-card-vin-tail">…{vin.slice(-VIN_CARD_TAIL)}</span></span> : null}
    </div>
  )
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

/** The holder; an empty one is a dash in the table and left out on phone cards. */
function CustomerCell({ value }: { value: string }) {
  const isMobile = useIsMobile()
  if (!value && isMobile) return null
  return <ValueOrDash value={value} />
}

function useVehicleListColumns(
  t: TFunction<'vehicles'>,
  canSortCustomer: boolean,
  canOpenStock: boolean,
  customColumns: ColumnDef<VehicleRow>[],
) {
  return useMemo<ColumnDef<VehicleRow>[]>(
    () => [
      {
        id: 'icon',
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title="" className="w-[50px]" />
        ),
        cell: () => (
          <div className="w-[50px]">
            <CarFront className="h-4 w-4 text-muted-foreground" />
          </div>
        ),
        enableSorting: false,
        enableHiding: false,
      },
      {
        accessorKey: 'plate',
        meta: { mobile: 'trailing' },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('list.columns.plate')} />
        ),
        cell: ({ row }) => (
          <span className="md:whitespace-nowrap">{vehiclePlateLabel(row.original.plate, row.original.vin, t('list.noPlate'))}</span>
        ),
      },
      {
        accessorKey: 'vehicle',
        meta: { rowLink: true, mobile: 'title' },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('list.columns.makeModel')} />
        ),
        cell: ({ row }) => (
          <span className="inline-flex flex-wrap items-center gap-2">
            {row.original.vehicle}
            <VehicleKindBadges vehicle={row.original} />
          </span>
        ),
      },
      {
        accessorKey: 'year',
        meta: { hideOnTablet: true, alwaysExport: true },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('list.columns.year')} />
        ),
        cell: ({ row }) => (row.original.year > 0 ? row.original.year : ''),
      },
      {
        accessorKey: 'vin',
        meta: { hideOnTablet: true, alwaysExport: true },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('list.columns.vin')} />
        ),
        cell: ({ row }) => (row.original.vin ? <span className="text-xs">{row.original.vin}</span> : <EmptyValue />),
      },
      {
        accessorKey: 'customer',
        enableSorting: canSortCustomer,
        meta: { mobile: 'subtitle' },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('list.columns.customer')} />
        ),
        cell: ({ row }) => (
          <>
            {row.original.isStock ? (
              <StockBadge id={row.original.id} vehicle={row.original.vehicle} linked={canOpenStock} t={t} />
            ) : (
              <CustomerCell value={row.original.customer} />
            )}
            <VehicleCardMeta year={row.original.year} vin={row.original.vin} t={t} />
          </>
        ),
      },
      ...customColumns,
    ],
    [canSortCustomer, canOpenStock, customColumns, t],
  )
}

function VehicleListCreate({ onSaved }: Pick<ComponentProps<typeof VehicleDialog>, 'onSaved'>) {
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
          <ListSiteScopeNote />
        </div>
        <RegistryActionButton variant="default" action={actions.create} record={{ id: '' }} runContext={actionNavigation} access={access} />
      </div>

      <VehicleDialog open={createDialogOpen} onOpenChange={setCreateDialogOpen} onSaved={onSaved} ownCreatedToast />
    </>
  )
}

function VehicleListEmptyAction() {
  const { t } = useTranslation('vehicles')
  const actions = createVehiclePageActions(t)
  const actionNavigation = useRecordActionNavigation()
  const access = useActionAccess()
  return (
    <RegistryActionButton
      variant="default"
      className="min-h-11"
      action={actions.create}
      record={{ id: '' }}
      runContext={actionNavigation}
      access={access}
      label={t('list.emptyAction')}
    />
  )
}

/** "No vehicles yet" + create only for the default kind; another kind (stock, all) is a filter, so it keeps the generic no-results text. */
function vehicleEmptyState(isError: boolean, kind: VehicleKind, message: string) {
  if (isError || kind !== DEFAULT_VEHICLE_KIND) return undefined
  return { message, action: <VehicleListEmptyAction /> }
}

export default function VehicleList() {
  const { t } = useTranslation('vehicles')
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

  const created = useVehicleCreated(list, rows, toVehicleRow)

  const peek = usePeekSearchParam()
  const rowBehaviour = useVehicleListRowBehaviour(t, navigate, peek.openPeek, rows)

  const columns = useVehicleListColumns(t, canSortCustomer, canOpenStock, customFields.columns)

  return (
    <>
      <VehicleListCreate onSaved={created.onSaved} />

      <DataTable
        columns={columns}
        data={created.rows}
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
        emptyState={listEmptyState(customFields, t('list.emptyFiltered'), vehicleEmptyState(list.isError, kind, t('list.empty')))}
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
