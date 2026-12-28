import { can, type Access } from '@/access/access'
import { PhotoThumbnail } from '@/features/vehicle-stock/photos/PhotoThumbnail'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { Car } from 'lucide-react'
import { toast } from 'sonner'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { StatusBadge, formatStatusLabel } from '@/components/status/StatusBadge'
import { Badge } from '@/components/ui/badge'
import { ReservationListInfo } from './ReservationListInfo'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useVehicleStockListState } from '@/api/vehicle-stock-list'
import {
  RESERVATION_EXPIRED_FILTER,
  SALE_DRAFT_FILTER,
  VEHICLE_STOCK_STATUS_OPTIONS,
  useDeleteVehiclePurchase,
  vehiclePurchaseDetailQueryOptions,
  vehicleStockDetailQueryOptions,
  type VehicleStockRow,
} from '@/api/vehicle-stock'
import { canOpenBackOfficeDetail } from '@/features/actions/action-role-predicates'
import { toDataTableContextActions } from '@/features/actions/entity-action'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishMountedRecordActions } from '@/features/actions/use-current-record-actions'
import { createVehicleStockDeleteDraftAction, createVehicleStockListActions } from '@/features/actions/vehicle-stock-actions'
import { formatCurrency, formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'
import { DraftStatusCell, DraftTitleDetails } from './vehicle-stock-draft-status'
import { useIsMobile } from '@/hooks/use-mobile'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { getErrorMessage } from '@/lib/error-utils'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { scheduleDetailPrefetch } from '@/lib/intent-prefetch'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import {
  reservedCustomerName,
  standingDays,
  standingTier,
  vehicleCardIdentity,
  type StandingTier,
} from './vehicle-stock-list-format'
import { NotDeliverableBadge } from './arrival/ArrivalBlockedBadge'
import { VehicleStockFilterFields } from './VehicleStockFilterFields'

function useVehicleStockDraftActions(rows: VehicleStockRow[], access: Access) {
  const { t } = useTranslation('vehicleStock')
  const deletePurchase = useDeleteVehiclePurchase()
  const deleteDraft = useMemo(() => createVehicleStockDeleteDraftAction(t), [t])
  const onDeleteDraft = useCallback(async (purchaseId: string) => {
    try {
      await deletePurchase.mutateAsync(purchaseId)
      toast.success(t('stockList.draftDeleted'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('stockList.deleteDraftFailed')))
    }
  }, [deletePurchase, t])
  const deleteContext = useMemo(() => ({ onDeleteDraft }), [onDeleteDraft])
  const draftRows = useMemo(
    () => rows.flatMap((row) => (
      row.draft_purchase_id && !row.trade_in_pending ? [{ id: row.id, draft_purchase_id: row.draft_purchase_id }] : []
    )),
    [rows],
  )
  const deleteDefinitions = useMemo(() => [deleteDraft], [deleteDraft])
  usePublishMountedRecordActions(
    'vehicle_stock_list',
    draftRows,
    deleteDefinitions,
    deleteContext,
    access,
    t('stockList.deleteDraftTitle'),
  )
  const contextActions = (row: VehicleStockRow) => toDataTableContextActions([deleteDraft], access, row, deleteContext)
  return { contextActions, deleteDraft, deleteContext }
}

const STANDING_TIER_CLASS: Record<StandingTier, string> = {
  normal: '',
  warning: 'border-warning text-warning',
  critical: '',
}

function StandingDaysCell({ receivedAt, now }: { receivedAt: string | null | undefined; now: number }) {
  const { t } = useTranslation('vehicleStock')
  const days = standingDays(receivedAt, now)
  if (days == null) return <span>{t('shared.emDash')}</span>
  const tier = standingTier(days)
  const label = tier === 'normal' ? t('stockList.standingDaysAria', { count: days }) : t('stockList.standingDaysLong', { count: days })
  return (
    <Badge
      variant={tier === 'critical' ? 'destructive' : 'outline'}
      className={cn('tabular-nums', STANDING_TIER_CLASS[tier])}
      data-testid="stock-standing-days"
      data-tier={tier}
      aria-label={label}
      title={label}
    >
      {t('stockList.standingDaysUnit', { count: days })}
    </Badge>
  )
}

function inventoryKindLabel(t: TFunction<'vehicleStock'>, role: string) {
  const labels: Record<string, string> = {
    NEW: t('stockList.kind.NEW'),
    DEMO: t('stockList.kind.DEMO'),
    USED: t('stockList.kind.USED'),
  }
  return labels[role] ?? labels.USED
}

function listFilterLabel(t: TFunction<'vehicleStock'>, status: string) {
  if (status === RESERVATION_EXPIRED_FILTER) return t('stockList.reservationExpiredFilter')
  return status === SALE_DRAFT_FILTER ? t('stockList.saleDraftFilter') : formatStatusLabel(status)
}

function stockRowPath(row: VehicleStockRow) {
  return row.draft_purchase_id
    ? `/vehicle-stock/purchases/${row.draft_purchase_id}`
    : `/vehicle-stock/${row.id}`
}

export default function VehicleStockList() {
  const { t } = useTranslation('vehicleStock')
  useEffect(() => {
    void ensureNamespaceLoaded('vehicleStock')
  }, [])
  const navigate = useNavigate()
  const access = useActionAccess()
  const isPhone = useIsMobile()
  const queryClient = useQueryClient()
  const { queryParams, columnFilters, setColumnFilters, ...tableState } = useDataTableQuery({ defaultPageSize: 10 })
  const statusFilter = queryParams.filters.find((filter) => filter.field === 'stock_status')?.value
  const { rows, tableProps } = useVehicleStockListState(queryParams)
  const { contextActions: draftRowActions, deleteDraft, deleteContext } = useVehicleStockDraftActions(rows, access)

  const { setPagination } = tableState
  // Every filter change starts on page 1 again; an empty value removes the filter from the address.
  const setFilter = useCallback((id: string, value: string) => {
    setPagination((previous) => ({ ...previous, pageIndex: 0 }))
    setColumnFilters((previous) => {
      const without = previous.filter((filter) => filter.id !== id)
      return value === '' ? without : [...without, { id, value }]
    })
  }, [setColumnFilters, setPagination])
  const handleStatusFilter = (value: string) => setFilter('stock_status', value === '_all' ? '' : value)
  const [now] = useState(() => Date.now())
  const na = t('shared.notAvailable')
  const emDash = t('shared.emDash')

  const columns = useMemo<ColumnDef<VehicleStockRow>[]>(
    () => [
      {
        id: 'icon',
        header: ({ column }) => (
          <DataTableColumnHeader
            column={column}
            title={t('stockList.columns.rowIndicator')}
            className="w-[50px] sr-only"
          />
        ),
        cell: () => (
          <div className="w-[50px]">
            <Car className="h-4 w-4 text-muted-foreground" />
          </div>
        ),
        enableSorting: false,
        enableHiding: false,
        meta: { hideOnTablet: true },
      },
      {
        accessorKey: 'make',
        meta: { mobile: 'title' },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('stockList.columns.make')} />
        ),
        cell: ({ row }) => (
          <span className="flex items-center gap-2">
            {row.original.cover_photo_id && can(access, 'vehicle_stock.photo.read') ? (
              <PhotoThumbnail
                vehicleId={row.original.id}
                photoId={row.original.cover_photo_id}
                alt={t('vehiclePhotos.cover')}
                className="h-9 w-12"
              />
            ) : null}
            <span className="flex flex-col items-start">
              <span className="font-medium">
                {row.original.make} {row.original.model}
              </span>
              {row.original.draft_purchase_id ? (
                <DraftTitleDetails row={row.original} access={access} deleteAction={deleteDraft} deleteContext={deleteContext} />
              ) : null}
            </span>
          </span>
        ),
      },
      {
        accessorKey: 'stock_status',
        meta: { mobile: 'status' },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('stockList.columns.status')} />
        ),
        cell: ({ row }) => row.original.draft_purchase_id ? (
          <DraftStatusCell row={row.original} />
        ) : (
          <span className="flex min-w-0 max-w-[10rem] flex-wrap items-center justify-end gap-1 sm:max-w-none sm:justify-start">
            {row.original.stock_status && row.original.stock_status !== 'IN_STOCK' ? (
              <StatusBadge status={row.original.stock_status} />
            ) : null}
            <ReservationListInfo row={row.original} />
            {row.original.open_sale ? (
              <Badge
                variant="outline"
                data-testid="stock-sale-draft-badge"
                title={`${row.original.open_sale.sale_number} ${row.original.open_sale.customer_name ?? ''}`}
              >
                {t('stockList.saleDraftFilter')}
              </Badge>
            ) : null}
            {row.original.not_deliverable ? <NotDeliverableBadge /> : null}
            {(row.original.open_notice_count ?? 0) > 0 ? (
              <Badge variant="destructive" data-testid="stock-open-recall-badge">
                {t('stockList.openNoticeBadge')}
              </Badge>
            ) : null}
          </span>
        ),
      },
      {
        accessorKey: 'mileage',
        meta: { numeric: true },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('stockList.columns.mileage')} />
        ),
        cell: ({ row }) => (row.original.mileage == null ? emDash : formatNumber(row.original.mileage)),
      },
      {
        id: 'listing_price',
        accessorFn: (row) => row.listing_price_gross_eur ?? null,
        meta: { numeric: true, mobile: 'trailing' },
        header: ({ column }) => (
          // Compact: the column menu would push the price out of view on a 768 px tablet.
          <DataTableColumnHeader column={column} title={t('stockList.columns.price')} compact />
        ),
        cell: ({ row }) =>
          row.original.listing_price_gross_eur == null ? emDash : formatCurrency(row.original.listing_price_gross_eur),
      },
      {
        accessorKey: 'plate',
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('stockList.columns.plate')} />
        ),
        cell: ({ row }) => row.original.plate || na,
      },
      {
        accessorKey: 'year',
        meta: { mobile: 'subtitle' },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('stockList.columns.year')} />
        ),
        // Phone cards put everything that tells two equal models apart on the line under the name.
        cell: ({ row }) => (isPhone ? vehicleCardIdentity(row.original) : row.original.year),
      },
      {
        id: 'stock_days',
        accessorFn: (row) => row.stock_received_at ?? null,
        meta: { mobile: 'details' },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('stockList.columns.standingDays')} />
        ),
        cell: ({ row }) => <StandingDaysCell receivedAt={row.original.stock_received_at} now={now} />,
      },
      {
        accessorKey: 'inventory_role',
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('stockList.columns.kind')} />
        ),
        cell: ({ row }) => inventoryKindLabel(t, row.original.inventory_role),
        enableSorting: false,
      },
      {
        id: 'reserved_for',
        accessorFn: (row) => reservedCustomerName(row.reserved_for_customer),
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('stockList.columns.reservedFor')} />
        ),
        cell: ({ row }) => reservedCustomerName(row.original.reserved_for_customer) ?? emDash,
        enableSorting: false,
      },
      {
        id: 'location',
        accessorFn: (row) => row.location?.name ?? null,
        meta: { defaultHidden: true, label: t('stockList.columns.location') },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('stockList.columns.location')} />
        ),
        cell: ({ row }) => row.original.location?.name ?? emDash,
        enableSorting: false,
      },
      {
        accessorKey: 'vin',
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('stockList.columns.vin')} />
        ),
        cell: ({ row }) => <span className="text-xs">{row.original.vin || na}</span>,
      },
      {
        accessorKey: 'color',
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('stockList.columns.color')} />
        ),
        cell: ({ row }) => row.original.color || emDash,
      },
    ],
    [access, deleteContext, deleteDraft, emDash, isPhone, na, now, t],
  )

  const listActions = useMemo(() => createVehicleStockListActions(t), [t])
  const listRunContext = useMemo(() => ({ navigate }), [navigate])

  return (
    <>
      <div className={PAGE_HEADER_ROW}>
        <div className="min-w-0 max-sm:w-full">
          <h1 className="text-2xl font-semibold tracking-tight">{t('stockList.title')}</h1>
        </div>
        <div className="flex gap-2 max-sm:flex-wrap">
          <RegistryActionButton
            action={listActions.reports}
            record={{}}
            runContext={listRunContext}
            access={access}
            variant="outline"
            showIcon={false}
          />
          <RegistryActionButton
            action={listActions.sales}
            record={{}}
            runContext={listRunContext}
            access={access}
            variant="outline"
            showIcon={false}
          />
          <RegistryActionButton
            action={listActions.createPurchase}
            record={{}}
            runContext={listRunContext}
            access={access}
            variant="default"
          />
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Select value={statusFilter ?? '_all'} onValueChange={handleStatusFilter}>
          <SelectTrigger className="h-11 w-[220px] max-w-full md:h-8" aria-label={t('stockList.statusFilterAria')}>
            <SelectValue placeholder={t('stockList.allStatuses')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="_all">{t('stockList.allStatuses')}</SelectItem>
            {VEHICLE_STOCK_STATUS_OPTIONS.map((status) => (
              <SelectItem key={status} value={status}>
                {listFilterLabel(t, status)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <VehicleStockFilterFields values={queryParams.filters} onChange={setFilter} />
      </div>

      {/* Tablet: toolbar buttons wrap instead of squeezing the search field; tighter cells keep the key columns in view. */}
      <div className="md:[&_[data-list-filter]]:min-w-72 md:max-lg:[&_td]:px-1.5 md:max-lg:[&_th]:px-1.5">
      <DataTable
        columns={columns}
        data={rows}
        saveViewTitle={t('stockList.saveViewTitle')}
        {...tableProps}
        columnFilters={columnFilters}
        setColumnFilters={setColumnFilters}
        searchPlaceholder={t('stockList.searchPlaceholder')}
        suggestionType="stock_vehicle"
        suggestionsApplySearch
        rowBehaviour={{
          onRowClick: (row) => navigate(stockRowPath(row)),
          onRowPrefetch: (row) => {
            if (!canOpenBackOfficeDetail(access)) return
            if (row.draft_purchase_id) {
              scheduleDetailPrefetch(
                queryClient,
                vehiclePurchaseDetailQueryOptions(row.draft_purchase_id),
              )
              return
            }
            scheduleDetailPrefetch(queryClient, vehicleStockDetailQueryOptions(row.id))
          },
          getRowContextActions: draftRowActions,
        }}
        {...tableState}
      />
      </div>
    </>
  )
}
