import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { buildFleetRows, fleetVehicleLabel, type FleetRow } from './loaner-fleet-rows'
import { filterFleetRows, sortFleetRows } from './loaner-fleet-search'
import { History, Plus } from 'lucide-react'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { useLoanerSelectedVehicle } from './use-loaner-selected-vehicle'
import { useLoanerPageActions } from './use-loaner-page-actions'
import { useLoanerOutDialogs } from './use-loaner-out-dialogs'
import { LoanerAddVehicleDialog } from './LoanerAddVehicleDialog'
import { LoanerExtendDialog } from './LoanerExtendDialog'
import { LoanerLinkOrderDialog } from './LoanerLinkOrderDialog'
import { LoanerOpenFeesCard } from './components/LoanerOpenFeesCard'
import { LoanerHandOverDialog } from './LoanerHandOverDialog'
import { LoanerFleetDialogs, LoanerInactiveFilter, useLoanerFleetManagement } from './use-loaner-fleet-management'
import { LoanerBookingFormDialog, type LoanerBookingFormTarget } from './LoanerBookingFormDialog'
import { LoanerVehicleBookingsCard } from './components/LoanerVehicleBookingsCard'
import { LoanerTodayCard } from './components/LoanerTodayCard'
import { LoanerContactDialog } from './LoanerContactDialog'
import { LoanerInsuranceCard } from './components/LoanerInsuranceCard'
import { LoanerDueHints } from './LoanerDueHints'
import {
  useCancelLoanerBooking,
  useLoanerBookings,
  useLoanerFleet,
  useNoShowLoanerBooking,
  useNotPickedUpLoanerBookings,
  useOverdueLoanerBookings,
  type LoanerBooking,
} from '@/api/loaner-vehicles'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { Badge } from '@/components/ui/badge'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { LoanerReturnDialog } from './LoanerReturnDialog'
import { LoanerFleetOverview } from './LoanerFleetOverview'
import { LoanerFleetStatus } from './LoanerFleetStatus'
import { useLoanerFleetFinder } from './use-loaner-fleet-finder'
import { withPeriodColumn } from './loaner-period-column'
import type { LoanerPeriod } from './loaner-datetime'
import { loanerFleetEmptyState } from './loaner-fleet-empty'

export default function LoanerVehiclesPage() {
  const { t } = useTranslation('workshop')
  const { ...tableState } = useDataTableQuery({
    defaultPageSize: 25,
  })
  const fleetManagement = useLoanerFleetManagement()
  const { data: fleetData, isLoading: fleetLoading, isError: fleetError } = useLoanerFleet(fleetManagement.fleetOptions)
  const overdue = useOverdueLoanerBookings()
  const notPickedUp = useNotPickedUpLoanerBookings()
  const current = useLoanerBookings()
  const overdueData = overdue.data
  const notPickedUpData = notPickedUp.data
  const { data: bookingsData, isError: bookingsFailed } = current

  const [addVehicleOpen, setAddVehicleOpen] = useState(false)
  const [bookingTarget, setBookingTarget] = useState<LoanerBookingFormTarget | null>(null)
  const [handOverBooking, setHandOverBooking] = useState<LoanerBooking | null>(null)
  const [returnBooking, setReturnBooking] = useState<LoanerBooking | null>(null)
  const outDialogs = useLoanerOutDialogs()

  const { selectedVehicleId, selectVehicle, bookingsCardRef } = useLoanerSelectedVehicle()
  const cancelBooking = useCancelLoanerBooking()
  const noShowBooking = useNoShowLoanerBooking()

  const selectedVehicle = fleetData?.data?.find((v) => v.id === selectedVehicleId)
  const overdueCount = overdueData?.data?.length ?? 0

  const vehicleBookings = useMemo(() => {
    if (!selectedVehicleId) return []
    return (bookingsData?.data ?? []).filter(
      (booking) => booking.loanerVehicleId === selectedVehicleId,
    )
  }, [bookingsData, selectedVehicleId])

  const rows = useMemo(() => buildFleetRows(fleetData?.data ?? [], bookingsData?.data ?? [], t), [fleetData, bookingsData, t])
  const { search, sortField, sortDirection } = tableState.queryParams
  // Search and sort belong to the list: the week view has no search box, so nothing may be hidden there.
  const searchAndSort = useCallback(
    (all: typeof rows) => sortFleetRows(filterFleetRows(all, search), sortField, sortDirection),
    [search, sortField, sortDirection],
  )
  const finder = useLoanerFleetFinder(rows, fleetData?.data, bookingsData?.data, bookingsFailed, searchAndSort)
  const bookVehicle = (vehicleId: string | null, range: LoanerPeriod | undefined = finder.bookingRange) =>
    setBookingTarget({ kind: 'create', vehicleId, range })

  const columns: ColumnDef<FleetRow>[] = [
    {
      accessorKey: 'displayName',
      meta: { mobile: 'title' },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('loaner.columns.name')} />,
    },
    {
      accessorKey: 'vehicleLabel',
      meta: { mobile: 'subtitle' },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('loaner.columns.vehicle')} />,
    },
    {
      id: 'due',
      meta: { mobile: 'additional' },
      header: t('loaner.columns.due'),
      cell: ({ row }) => <LoanerDueHints pickerl={row.original.pickerl} insuranceValidUntil={row.original.insuranceValidUntil} />,
    },
    {
      accessorKey: 'customerName',
      meta: { mobile: 'additional' },
      header: t('loaner.columns.atCustomer'),
      cell: ({ row }) =>
        row.original.customerName ? (
          <Link
            to={`/customers/${row.original.customerId}`}
            className='inline-flex min-h-11 items-center font-medium underline-offset-4 hover:underline'
            onClick={(event) => event.stopPropagation()}
          >
            {row.original.customerName}
          </Link>
        ) : null,
    },
    {
      accessorKey: 'returnDue',
      // Phone cards have no header, so the field label comes from here.
      meta: { mobile: 'additional', label: t('loaner.columns.returnDue') },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('loaner.columns.returnDue')} />,
      cell: ({ row }) =>
        row.original.returnDue ? (
          <span className={row.original.overdueDays > 0 ? 'font-medium text-destructive' : undefined}>
            {row.original.returnDue}
            {row.original.overdueDays > 0 ? (
              <Badge variant='destructive' className='ml-2'>
                {row.original.overdueLabel}
              </Badge>
            ) : null}
          </span>
        ) : null,
    },
    {
      accessorKey: 'nextReservation',
      meta: { mobile: 'additional' },
      header: t('loaner.columns.nextReservation'),
    },
    {
      accessorKey: 'dailyRate',
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('loaner.cost.dailyRate')} />,
    },
    {
      accessorKey: 'status',
      meta: { mobile: 'status' },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('loaner.columns.status')} />,
      cell: ({ row }) => <LoanerFleetStatus status={row.original.status} orderNumber={row.original.openOrderNumber} />,
    },
  ]

  function openHandOverDialog(booking: LoanerBooking) {
    setHandOverBooking(booking)
  }

  function openReturnDialog(booking: LoanerBooking) {
    setReturnBooking(booking)
  }


  const { fleetButtonProps, bookingButtonProps, getFleetRowActions, getLoanRowActions } = useLoanerPageActions({
    bookingsData,
    overdueData,
    notPickedUpData,
    selectedVehicleId,
    vehicleBookings,
    selectedVehicle,
    cancelBooking: cancelBooking.mutateAsync,
    markNoShow: noShowBooking.mutateAsync,
    updateVehicle: fleetManagement.updateVehicle,
    openVehicleDialog: fleetManagement.openVehicleDialog,
    openAddVehicle: () => setAddVehicleOpen(true),
    openBooking: () => bookVehicle(selectedVehicleId),
    openEdit: (booking) => setBookingTarget({ kind: 'edit', booking }),
    openHandOver: openHandOverDialog,
    openReturn: openReturnDialog,
    openExtend: outDialogs.openExtend,
    openLinkOrder: outDialogs.openLinkOrder,
    openContact: outDialogs.openContact,
  })

  const tableColumns = withPeriodColumn(columns, { t, kinds: finder.kinds, orderNumbers: finder.orderNumbers, buttonProps: fleetButtonProps, onBook: bookVehicle })

  return (
    <div className='space-y-6'>
      <div className={PAGE_HEADER_ROW}>
        <div className='min-w-0 max-sm:w-full'>
          <div className='flex items-center gap-3'>
            <h1 className='text-2xl font-semibold tracking-tight'>{t('loaner.title')}</h1>
            {overdueCount > 0 ? (
              <Badge variant='destructive' className='tabular-nums'>
                {t('loaner.overdueBadge', { count: overdueCount })}
              </Badge>
            ) : null}
          </div>
        </div>
        <div className='flex flex-wrap gap-2'>
          <RegistryActionByIdButton
            {...fleetButtonProps}
            actionId={ENTITY_ACTION_IDS.loanerVehicleWhoHad}
            variant='outline'
            className='min-h-11'
            icon={History}
            label={t('loaner.whoHad.title')}
          />
          <RegistryActionByIdButton
            {...fleetButtonProps}
            actionId={ENTITY_ACTION_IDS.loanerVehicleAdd}
            variant='default'
            icon={Plus}
            label={t('loaner.addVehicle')}
          />
        </div>
      </div>

      <LoanerTodayCard overdue={overdue} notPickedUp={notPickedUp} current={current} buttonProps={bookingButtonProps} />

      <LoanerFleetOverview
        finder={finder}
        fleet={fleetData?.data}
        bookings={bookingsData?.data}
        buttonProps={fleetButtonProps}
        onBook={bookVehicle}
        onSelect={selectVehicle}
        list={
          <DataTable
            columns={tableColumns}
            data={finder.rows}
            isLoading={fleetLoading}
            pageCount={1}
            pageSizeOptions={[]}
            searchPlaceholder={t('loaner.searchPlaceholder')}
            emptyState={loanerFleetEmptyState(t, fleetError, fleetButtonProps, finder.filteredOut)}
            toolbarFilters={
              <LoanerInactiveFilter checked={fleetManagement.showInactive} onChange={fleetManagement.setShowInactive} />
            }
            rowBehaviour={{
              getRowContextActions: (row) => [...getLoanRowActions(row.id), ...getFleetRowActions(row)],
              getRowAccessibleName: (row) => t('loaner.rowAria', { name: row.displayName }),
              onRowClick: (row) => selectVehicle(row.id, { toggle: true }),
              isRowSelected: (row) => row.id === selectedVehicleId,
            }}
            {...tableState}
          />
        }
      />

      {selectedVehicleId && selectedVehicle ? (
        <div key={selectedVehicleId} ref={bookingsCardRef} tabIndex={-1} className='scroll-mt-4 outline-none'>
        <LoanerVehicleBookingsCard
          key={selectedVehicle.id}
          vehicle={selectedVehicle}
          vehicleLabel={fleetVehicleLabel(selectedVehicle)}
          bookings={vehicleBookings}
          buttonProps={bookingButtonProps}
          bookAction={
            <div className='flex flex-wrap gap-2'>
              <RegistryActionByIdButton
                {...fleetButtonProps}
                actionId={ENTITY_ACTION_IDS.loanerVehicleCorrectReturn}
                variant='outline'
                showIcon={false}
                label={t('loaner.correction.title')}
              />
              <RegistryActionByIdButton
                {...fleetButtonProps}
                actionId={ENTITY_ACTION_IDS.loanerVehicleBook}
                variant='outline'
                icon={Plus}
                label={t('loaner.booking')}
              />
            </div>
          }
        />
        </div>
      ) : null}

      <LoanerInsuranceCard fleet={fleetData} />

      <LoanerOpenFeesCard />

      <LoanerAddVehicleDialog open={addVehicleOpen} onOpenChange={setAddVehicleOpen} />

      <LoanerBookingFormDialog target={bookingTarget} fleet={fleetData?.data} onClose={() => setBookingTarget(null)} />

      <LoanerHandOverDialog booking={handOverBooking} onClose={() => setHandOverBooking(null)} />

      <LoanerFleetDialogs
        dialog={fleetManagement.dialog}
        fleet={fleetData}
        bookings={bookingsData}
        onClose={fleetManagement.closeDialog}
      />

      <LoanerExtendDialog booking={outDialogs.extendBooking} onClose={outDialogs.close} />

      <LoanerLinkOrderDialog booking={outDialogs.linkOrderBooking} onClose={outDialogs.close} />

      <LoanerContactDialog booking={outDialogs.contactBooking} onClose={outDialogs.close} />

      <LoanerReturnDialog booking={returnBooking} onClose={() => setReturnBooking(null)} />
    </div>
  )
}
