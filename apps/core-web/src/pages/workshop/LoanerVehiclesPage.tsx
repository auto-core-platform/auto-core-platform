import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { buildFleetRows, fleetVehicleLabel, type FleetRow } from './loaner-fleet-rows'
import { Plus } from 'lucide-react'
import { LoanerAvailabilityCard } from './LoanerAvailabilityCard'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { LOANER_VEHICLE_SEARCH_PARAM } from '@/features/actions/loaner-actions'
import { useLoanerPageActions } from './use-loaner-page-actions'
import { LoanerAddVehicleDialog } from './LoanerAddVehicleDialog'
import { LoanerExtendDialog } from './LoanerExtendDialog'
import { LoanerHandOverDialog } from './LoanerHandOverDialog'
import { LoanerFleetDialogs, LoanerInactiveFilter, useLoanerFleetManagement } from './use-loaner-fleet-management'
import { LoanerBookingFormDialog, type LoanerBookingFormTarget } from './LoanerBookingFormDialog'
import { LoanerVehicleBookingsCard } from './components/LoanerVehicleBookingsCard'
import { LoanerNotPickedUpCard } from './components/LoanerNotPickedUpCard'
import { LoanerOverdueCard } from './components/LoanerOverdueCard'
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
import { StatusBadge } from '@/components/status/StatusBadge'
import { Badge } from '@/components/ui/badge'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { LoanerReturnDialog } from './LoanerReturnDialog'

export default function LoanerVehiclesPage() {
  const { t } = useTranslation('workshop')
  const [searchParams] = useSearchParams()
  const { ...tableState } = useDataTableQuery({
    defaultPageSize: 25,
  })
  const fleetManagement = useLoanerFleetManagement()
  const { data: fleetData, isLoading: fleetLoading } = useLoanerFleet(fleetManagement.fleetOptions)
  const { data: overdueData } = useOverdueLoanerBookings()
  const { data: notPickedUpData } = useNotPickedUpLoanerBookings()
  const { data: bookingsData } = useLoanerBookings()

  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null)
  const [addVehicleOpen, setAddVehicleOpen] = useState(false)
  const [bookingTarget, setBookingTarget] = useState<LoanerBookingFormTarget | null>(null)
  const [handOverBooking, setHandOverBooking] = useState<LoanerBooking | null>(null)
  const [returnBooking, setReturnBooking] = useState<LoanerBooking | null>(null)
  const [extendBooking, setExtendBooking] = useState<LoanerBooking | null>(null)

  const cancelBooking = useCancelLoanerBooking()
  const noShowBooking = useNoShowLoanerBooking()

  useEffect(() => {
    const vehicleFromQuery = searchParams.get(LOANER_VEHICLE_SEARCH_PARAM)
    if (vehicleFromQuery) {
      setSelectedVehicleId(vehicleFromQuery)
    }
  }, [searchParams])

  const overdueCount = overdueData?.data?.length ?? 0

  const vehicleBookings = useMemo(() => {
    if (!selectedVehicleId) return []
    return (bookingsData?.data ?? []).filter(
      (booking) => booking.loanerVehicleId === selectedVehicleId,
    )
  }, [bookingsData, selectedVehicleId])

  const rows = useMemo(() => buildFleetRows(fleetData?.data ?? [], bookingsData?.data ?? [], t), [fleetData, bookingsData, t])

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
      meta: { mobile: 'additional' },
      header: t('loaner.columns.returnDue'),
      cell: ({ row }) =>
        row.original.returnDue ? (
          <span className={row.original.overdueDays > 0 ? 'font-medium text-destructive' : undefined}>
            {row.original.returnDue}
            {row.original.overdueDays > 0 ? (
              <Badge variant='destructive' className='ml-2'>
                {t('loaner.overdueSince', { count: row.original.overdueDays })}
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
      cell: ({ row }) => <StatusBadge status={row.original.status} />,
    },
  ]

  function openHandOverDialog(booking: LoanerBooking) {
    setHandOverBooking(booking)
  }

  function openReturnDialog(booking: LoanerBooking) {
    setReturnBooking(booking)
  }

  function bookFromAvailability(vehicleId: string, range: { from: string; to: string }) {
    setSelectedVehicleId(vehicleId)
    setBookingTarget({ kind: 'create', vehicleId, range })
  }

  const selectedVehicle = fleetData?.data?.find((v) => v.id === selectedVehicleId)

  const { fleetButtonProps, bookingButtonProps, getFleetRowActions } = useLoanerPageActions({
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
    openBooking: () => setBookingTarget({ kind: 'create', vehicleId: selectedVehicleId }),
    openEdit: (booking) => setBookingTarget({ kind: 'edit', booking }),
    openHandOver: openHandOverDialog,
    openReturn: openReturnDialog,
    openExtend: setExtendBooking,
  })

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
        <RegistryActionByIdButton
          {...fleetButtonProps}
          actionId={ENTITY_ACTION_IDS.loanerVehicleAdd}
          variant='default'
          icon={Plus}
          label={t('loaner.addVehicle')}
        />
      </div>

      <LoanerAvailabilityCard onBook={bookFromAvailability} />

      <DataTable
        columns={columns}
        data={rows}
        isLoading={fleetLoading}
        pageCount={1}
        pageSizeOptions={[]}
        searchPlaceholder={t('loaner.searchPlaceholder')}
        toolbarFilters={
          <LoanerInactiveFilter checked={fleetManagement.showInactive} onChange={fleetManagement.setShowInactive} />
        }
        rowBehaviour={{
          getRowContextActions: (row) => getFleetRowActions(row),
          getRowAccessibleName: (row) => t('loaner.rowAria', { name: row.displayName }),
          onRowClick: (row) =>
            setSelectedVehicleId((current) => (current === row.id ? null : row.id)),
        }}
        {...tableState}
      />

      {selectedVehicleId && selectedVehicle ? (
        <LoanerVehicleBookingsCard
          key={selectedVehicle.id}
          vehicle={selectedVehicle}
          vehicleLabel={fleetVehicleLabel(selectedVehicle)}
          bookings={vehicleBookings}
          buttonProps={bookingButtonProps}
          bookAction={
            <RegistryActionByIdButton
              {...fleetButtonProps}
              actionId={ENTITY_ACTION_IDS.loanerVehicleBook}
              variant='outline'
              icon={Plus}
              label={t('loaner.booking')}
            />
          }
        />
      ) : null}

      <LoanerNotPickedUpCard data={notPickedUpData} buttonProps={bookingButtonProps} />

      <LoanerOverdueCard data={overdueData} buttonProps={bookingButtonProps} />

      <LoanerAddVehicleDialog open={addVehicleOpen} onOpenChange={setAddVehicleOpen} />

      <LoanerBookingFormDialog target={bookingTarget} onClose={() => setBookingTarget(null)} />

      <LoanerHandOverDialog booking={handOverBooking} onClose={() => setHandOverBooking(null)} />

      <LoanerFleetDialogs
        dialog={fleetManagement.dialog}
        fleet={fleetData}
        bookings={bookingsData}
        onClose={fleetManagement.closeDialog}
      />

      <LoanerExtendDialog booking={extendBooking} onClose={() => setExtendBooking(null)} />

      <LoanerReturnDialog booking={returnBooking} onClose={() => setReturnBooking(null)} />
    </div>
  )
}
