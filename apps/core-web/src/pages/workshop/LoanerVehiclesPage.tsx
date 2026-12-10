import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { formatDateTime } from '@/lib/format'
import { occupancyOf, sortOverdueFirst } from './loaner-fleet-occupancy'
import { Plus } from 'lucide-react'
import { LoanerAvailabilityCard } from './LoanerAvailabilityCard'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { LOANER_VEHICLE_SEARCH_PARAM, loanerBookingActionId } from '@/features/actions/loaner-actions'
import { LoanerBookingActionButtons, useLoanerPageActions } from './use-loaner-page-actions'
import { LoanerExtendDialog } from './LoanerExtendDialog'
import { toLocalDateTimeInput } from './loaner-datetime'
import { LoanerNotPickedUpCard } from './components/LoanerNotPickedUpCard'
import { toast } from 'sonner'
import { getErrorMessage } from '@/lib/error-utils'
import {
  useCancelLoanerBooking,
  useCreateLoanerBooking,
  useCreateLoanerVehicle,
  useHandOverLoanerBooking,
  useLoanerBookings,
  useLoanerFleet,
  useNoShowLoanerBooking,
  useNotPickedUpLoanerBookings,
  useOverdueLoanerBookings,
  getLoanerBookingCustomerLabel,
  type LoanerBooking,
  type LoanerVehicle,
} from '@/api/loaner-vehicles'
import { useWorkshopOrders, useWorkshopSearch } from '@/api/workshop'
import type { Customer, Vehicle } from '@/api/types'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { LoanerLicenceField, LoanerNumberField } from './LoanerProtocolFields'
import { hasLoanerProtocolErrors, validateLoanerProtocol, type LoanerProtocolErrors } from './loaner-protocol-validation'
import { LoanerDailyRateField } from './LoanerDailyRateField'
import { LoanerReturnDialog } from './LoanerReturnDialog'
import { formatLoanerDailyRate } from './loaner-return-cost'

type FleetRow = {
  id: string
  displayName: string
  vehicleLabel: string
  status: LoanerVehicle['status']
  dailyRate: string
  active: boolean
  customerId: string
  customerName: string
  returnDue: string
  overdueDays: number
  nextReservation: string
}

function fleetVehicleLabel(vehicle: LoanerVehicle) {
  if (vehicle.vehicle) {
    const plate = vehicle.vehicle.plate ? ` · ${vehicle.vehicle.plate}` : ''
    return `${vehicle.vehicle.year} ${vehicle.vehicle.make} ${vehicle.vehicle.model}${plate}`
  }
  return vehicle.displayName
}

function vehicleSearchLabel(vehicle: Vehicle) {
  const plate = vehicle.plate ? ` · ${vehicle.plate}` : ''
  return `${vehicle.year} ${vehicle.make} ${vehicle.model}${plate}`
}

export default function LoanerVehiclesPage() {
  const { t } = useTranslation('workshop')
  const [searchParams] = useSearchParams()
  const { ...tableState } = useDataTableQuery({
    defaultPageSize: 25,
  })
  const { data: fleetData, isLoading: fleetLoading } = useLoanerFleet()
  const { data: overdueData } = useOverdueLoanerBookings()
  const { data: notPickedUpData } = useNotPickedUpLoanerBookings()
  const { data: bookingsData } = useLoanerBookings()

  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null)
  const [addVehicleOpen, setAddVehicleOpen] = useState(false)
  const [bookingDialogOpen, setBookingDialogOpen] = useState(false)
  const [handOverBooking, setHandOverBooking] = useState<LoanerBooking | null>(null)
  const [returnBooking, setReturnBooking] = useState<LoanerBooking | null>(null)
  const [extendBooking, setExtendBooking] = useState<LoanerBooking | null>(null)

  const [vehicleSearch, setVehicleSearch] = useState('')
  const [debouncedVehicleSearch, setDebouncedVehicleSearch] = useState('')
  const [selectedPoolVehicle, setSelectedPoolVehicle] = useState<Vehicle | null>(null)
  const [newDisplayName, setNewDisplayName] = useState('')

  const [bookingCustomer, setBookingCustomer] = useState<Customer | null>(null)
  const [bookingWorkshopOrderId, setBookingWorkshopOrderId] = useState('')
  const [bookingPlannedFrom, setBookingPlannedFrom] = useState(() => toLocalDateTimeInput())
  const [bookingPlannedTo, setBookingPlannedTo] = useState(() => {
    const end = new Date()
    end.setDate(end.getDate() + 1)
    return toLocalDateTimeInput(end.toISOString())
  })

  const [handOverOdometer, setHandOverOdometer] = useState('')
  const [handOverFuel, setHandOverFuel] = useState('')
  const [handOverLicenceChecked, setHandOverLicenceChecked] = useState(false)
  const [handOverDamageNotes, setHandOverDamageNotes] = useState('')
  const [handOverErrors, setHandOverErrors] = useState<LoanerProtocolErrors>({})


  const createVehicle = useCreateLoanerVehicle()
  const createBooking = useCreateLoanerBooking()
  const cancelBooking = useCancelLoanerBooking()
  const noShowBooking = useNoShowLoanerBooking()
  const handOver = useHandOverLoanerBooking()

  const { data: workshopSearchData } = useWorkshopSearch(debouncedVehicleSearch)
  const vehicleSearchResults =
    workshopSearchData?.data?.vehicles?.filter((vehicle) => vehicle.id) ?? []

  const { data: workshopOrdersData, isLoading: workshopOrdersLoading } =
    useWorkshopOrders(
      bookingCustomer
        ? {
            page: 1,
            pageSize: 50,
            filters: [{ field: 'customer_id', value: bookingCustomer.id }],
          }
        : undefined,
    )

  const customerWorkshopOrders = workshopOrdersData?.data ?? []

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedVehicleSearch(vehicleSearch), 250)
    return () => clearTimeout(timer)
  }, [vehicleSearch])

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

  const rows = useMemo<FleetRow[]>(() => {
    const now = new Date()
    const allBookings = bookingsData?.data ?? []
    const mapped = (fleetData?.data ?? []).map((vehicle) => {
      const { current, next, overdueDays } = occupancyOf(allBookings, vehicle.id, now)
      return {
        id: vehicle.id,
        displayName: vehicle.displayName,
        vehicleLabel: fleetVehicleLabel(vehicle),
        status: vehicle.status,
        dailyRate: formatLoanerDailyRate(vehicle.dailyRateCents, t('loaner.cost.noRate')),
        active: vehicle.active,
        customerId: current?.customerId ?? '',
        customerName: current ? getLoanerBookingCustomerLabel(current) : '',
        returnDue: current ? formatDateTime(current.plannedTo) : '',
        overdueDays,
        nextReservation: next
          ? `${getLoanerBookingCustomerLabel(next)} · ${t('loaner.nextReservationRange', {
              from: formatDateTime(next.plannedFrom),
              to: formatDateTime(next.plannedTo),
            })}`
          : '',
      }
    })
    return sortOverdueFirst(mapped)
  }, [fleetData, bookingsData, t])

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

  async function handleCreateVehicle() {
    if (!selectedPoolVehicle?.id || !newDisplayName.trim()) {
      toast.error(t('loaner.toast.vehicleRequired'))
      return
    }
    try {
      await createVehicle.mutateAsync({
        vehicleId: selectedPoolVehicle.id,
        displayName: newDisplayName.trim(),
      })
      toast.success(t('loaner.toast.vehicleAdded'))
      setAddVehicleOpen(false)
      setSelectedPoolVehicle(null)
      setVehicleSearch('')
      setNewDisplayName('')
    } catch (error) {
      toast.error(getErrorMessage(error, t('loaner.toast.saveFailed')))
    }
  }

  async function handleCreateBooking() {
    if (!selectedVehicleId) {
      toast.error(t('loaner.toast.selectVehicleFirst'))
      return
    }
    if (!bookingCustomer?.id) {
      toast.error(t('loaner.toast.customerRequired'))
      return
    }
    try {
      await createBooking.mutateAsync({
        loanerVehicleId: selectedVehicleId,
        customerId: bookingCustomer.id,
        workshopOrderId: bookingWorkshopOrderId || undefined,
        plannedFrom: new Date(bookingPlannedFrom).toISOString(),
        plannedTo: new Date(bookingPlannedTo).toISOString(),
      })
      toast.success(t('loaner.toast.bookingCreated'))
      setBookingDialogOpen(false)
      setBookingCustomer(null)
      setBookingWorkshopOrderId('')
    } catch (error) {
      toast.error(getErrorMessage(error, t('loaner.toast.bookingFailed')))
    }
  }

  function validateHandOverInputs() {
    const errors = validateLoanerProtocol({
      odometer: handOverOdometer,
      fuel: handOverFuel,
      licenceChecked: handOverLicenceChecked,
    })
    setHandOverErrors(errors)
    return !hasLoanerProtocolErrors(errors)
  }

  async function handleHandOver() {
    if (!handOverBooking || !validateHandOverInputs()) return
    try {
      await handOver.mutateAsync({
        id: handOverBooking.id,
        data: {
          odometerOut: Number(handOverOdometer),
          fuelOut: Number(handOverFuel),
          driverLicenceChecked: handOverLicenceChecked,
          damageNotesOut: handOverDamageNotes.trim() || undefined,
        },
      })
      toast.success(t('loaner.toast.handOverSuccess'))
      setHandOverBooking(null)
    } catch (error) {
      toast.error(getErrorMessage(error, t('loaner.toast.handOverFailed')))
    }
  }

  function openHandOverDialog(booking: LoanerBooking) {
    setHandOverOdometer('')
    setHandOverFuel('')
    setHandOverLicenceChecked(false)
    setHandOverDamageNotes('')
    setHandOverErrors({})
    setHandOverBooking(booking)
  }

  function openReturnDialog(booking: LoanerBooking) {
    setReturnBooking(booking)
  }

  function bookFromAvailability(vehicleId: string, range: { from: string; to: string }) {
    setSelectedVehicleId(vehicleId)
    setBookingPlannedFrom(range.from)
    setBookingPlannedTo(range.to)
    setBookingDialogOpen(true)
  }

  const selectedVehicle = fleetData?.data?.find((v) => v.id === selectedVehicleId)

  const { fleetButtonProps, bookingButtonProps } = useLoanerPageActions({
    bookingsData,
    overdueData,
    notPickedUpData,
    selectedVehicleId,
    vehicleBookings,
    selectedVehicle,
    cancelBooking: cancelBooking.mutateAsync,
    markNoShow: noShowBooking.mutateAsync,
    openAddVehicle: () => setAddVehicleOpen(true),
    openBooking: () => setBookingDialogOpen(true),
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
        rowBehaviour={{
          getRowAccessibleName: (row) => t('loaner.rowAria', { name: row.displayName }),
          onRowClick: (row) =>
            setSelectedVehicleId((current) => (current === row.id ? null : row.id)),
        }}
        {...tableState}
      />

      {selectedVehicleId && selectedVehicle ? (
        <Card>
          <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-3 space-y-0'>
            <div>
              <CardTitle>{t('loaner.bookingsTitle', { name: selectedVehicle.displayName })}</CardTitle>
              <p className='text-sm text-muted-foreground'>{fleetVehicleLabel(selectedVehicle)}</p>
            </div>
            <LoanerDailyRateField vehicle={selectedVehicle} />
            <RegistryActionByIdButton
              {...fleetButtonProps}
              actionId={ENTITY_ACTION_IDS.loanerVehicleBook}
              variant='outline'
              icon={Plus}
              label={t('loaner.booking')}
            />
          </CardHeader>
          <CardContent>
            {vehicleBookings.length === 0 ? (
              <Empty className='p-6 md:p-6'>
                <EmptyDescription>{t('loaner.noBookings')}</EmptyDescription>
              </Empty>
            ) : (
              <ol className='relative space-y-6 border-l border-border pl-6'>
                {vehicleBookings.map((booking) => (
                  <li key={booking.id} className='relative'>
                    <span className='absolute -left-[9px] top-1 h-4 w-4 rounded-full border-2 border-card bg-info ring-1 ring-info/30' />
                    <div className='flex flex-col gap-2 rounded-lg border border-border bg-card p-4 sm:flex-row sm:items-start sm:justify-between'>
                      <div className='space-y-1'>
                        <div className='flex flex-wrap items-center gap-2'>
                          <StatusBadge status={booking.status} />
                          <span className='text-sm text-muted-foreground'>
                            {formatDateTime(booking.plannedFrom)} –{' '}
                            {formatDateTime(booking.plannedTo)}
                          </span>
                        </div>
                        <p className='font-medium'>{getLoanerBookingCustomerLabel(booking)}</p>
                        {booking.workshopOrderId ? (
                          <p className='text-xs text-muted-foreground'>
                            {t('loaner.workshopOrderLabel')}{' '}
                            <Link
                              className='inline-flex min-h-11 items-center font-medium text-primary underline-offset-2 hover:underline'
                              to={`${APP_ROUTE_PATHS.workshopOrders}/${booking.workshopOrderId}`}
                            >
                              {booking.workshopOrder?.orderNumber ?? t('loaner.workshopOrderOpen')}
                            </Link>
                          </p>
                        ) : null}
                      </div>
                      <LoanerBookingActionButtons booking={booking} buttonProps={bookingButtonProps(booking)} />
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>
      ) : null}

      <LoanerNotPickedUpCard data={notPickedUpData} buttonProps={bookingButtonProps} />

      {overdueCount > 0 ? (
        <Card className='border-destructive/30 bg-destructive/5'>
          <CardHeader>
            <CardTitle className='text-destructive'>{t('loaner.overdueTitle')}</CardTitle>
          </CardHeader>
          <CardContent className='space-y-2'>
            {(overdueData?.data ?? []).map((booking) => (
              <div
                key={booking.id}
                className='flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/20 bg-card px-3 py-2 text-base md:text-sm'
              >
                <span>
                  {t('loaner.overdueUntil', {
                    customer: getLoanerBookingCustomerLabel(booking),
                    date: formatDateTime(booking.plannedTo),
                  })}
                </span>
                <div className='flex flex-wrap gap-2'>
                  <RegistryActionByIdButton
                    {...bookingButtonProps(booking)}
                    actionId={loanerBookingActionId(ENTITY_ACTION_IDS.loanerBookingExtend, booking.id)}
                    variant='outline'
                    label={t('loaner.extend')}
                  />
                  <RegistryActionByIdButton
                    {...bookingButtonProps(booking)}
                    actionId={loanerBookingActionId(ENTITY_ACTION_IDS.loanerBookingReturn, booking.id)}
                    variant='outline'
                    label={t('loaner.return')}
                  />
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      <Dialog open={addVehicleOpen} onOpenChange={setAddVehicleOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('loaner.addDialogTitle')}</DialogTitle>
          </DialogHeader>
          <div className='space-y-4'>
            <div className='space-y-2'>
              <Label htmlFor='loaner-vehicle-search'>{t('loaner.searchVehicle')}</Label>
              <Input
                id='loaner-vehicle-search'
                value={vehicleSearch}
                onChange={(event) => setVehicleSearch(event.target.value)}
                placeholder={t('loaner.searchVehiclePlaceholder')}
              />
              {vehicleSearchResults.length > 0 ? (
                <ul className='max-h-40 overflow-y-auto rounded-md border border-border text-sm'>
                  {vehicleSearchResults.map((vehicle) => (
                    <li key={vehicle.id}>
                      <button
                        type='button'
                        className='flex w-full px-3 py-2 text-left hover:bg-muted/50'
                        onClick={() => {
                          setSelectedPoolVehicle(vehicle)
                          setNewDisplayName(
                            newDisplayName.trim() ||
                              `${vehicle.make} ${vehicle.model}`.trim(),
                          )
                        }}
                      >
                        {vehicleSearchLabel(vehicle)}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              {selectedPoolVehicle ? (
                <p className='text-sm text-muted-foreground'>
                  {t('loaner.selected', { label: vehicleSearchLabel(selectedPoolVehicle) })}
                </p>
              ) : null}
            </div>
            <div className='space-y-2'>
              <Label htmlFor='loaner-display-name'>{t('loaner.displayName')}</Label>
              <Input
                id='loaner-display-name'
                value={newDisplayName}
                onChange={(event) => setNewDisplayName(event.target.value)}
                placeholder={t('loaner.displayNamePlaceholder')}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant='outline' onClick={() => setAddVehicleOpen(false)}>
              {t('actions.cancel')}
            </Button>
            <Button onClick={handleCreateVehicle} disabled={createVehicle.isPending}>
              {t('actions.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={bookingDialogOpen} onOpenChange={setBookingDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('loaner.newBookingTitle')}</DialogTitle>
          </DialogHeader>
          <div className='space-y-4'>
            <div className='space-y-2'>
              <Label>{t('loaner.customer')}</Label>
              <CustomerSearch value={bookingCustomer} onChange={setBookingCustomer} />
            </div>
            <div className='space-y-2'>
              <Label htmlFor='booking-order-id'>{t('loaner.workshopOrderOptional')}</Label>
              <Select
                value={bookingWorkshopOrderId || 'none'}
                onValueChange={(value) =>
                  setBookingWorkshopOrderId(value === 'none' ? '' : value)
                }
                disabled={!bookingCustomer}
              >
                <SelectTrigger id='booking-order-id'>
                  <SelectValue placeholder={t('loaner.selectOrder')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='none'>{t('loaner.noOrder')}</SelectItem>
                  {customerWorkshopOrders.map((order) => (
                    <SelectItem key={order.id} value={order.id}>
                      {order.order_number ?? order.id}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {bookingCustomer && !workshopOrdersLoading && customerWorkshopOrders.length === 0 ? (
                <p className='text-xs text-muted-foreground'>
                  {t('loaner.noOpenOrders')}
                </p>
              ) : null}
            </div>
            <div className='grid gap-4 sm:grid-cols-2'>
              <div className='space-y-2'>
                <Label htmlFor='booking-from'>{t('loaner.plannedFrom')}</Label>
                <Input
                  id='booking-from'
                  type='datetime-local'
                  value={bookingPlannedFrom}
                  onChange={(event) => setBookingPlannedFrom(event.target.value)}
                />
              </div>
              <div className='space-y-2'>
                <Label htmlFor='booking-to'>{t('loaner.plannedTo')}</Label>
                <Input
                  id='booking-to'
                  type='datetime-local'
                  value={bookingPlannedTo}
                  onChange={(event) => setBookingPlannedTo(event.target.value)}
                />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant='outline' onClick={() => setBookingDialogOpen(false)}>
              {t('actions.cancel')}
            </Button>
            <Button onClick={handleCreateBooking} disabled={createBooking.isPending}>
              {t('loaner.createBooking')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(handOverBooking)} onOpenChange={(open) => !open && setHandOverBooking(null)}>
        <DialogContent className='max-w-lg'>
          <DialogHeader>
            <DialogTitle>{t('loaner.handOverTitle')}</DialogTitle>
          </DialogHeader>
          <div className='space-y-4'>
            <LoanerNumberField
              id='handover-odometer'
              label={t('loaner.odometer')}
              value={handOverOdometer}
              error={handOverErrors.odometer}
              onChange={setHandOverOdometer}
            />
            <LoanerNumberField
              id='handover-fuel'
              label={t('loaner.fuel')}
              value={handOverFuel}
              error={handOverErrors.fuel}
              onChange={setHandOverFuel}
            />
            <LoanerLicenceField
              checked={handOverLicenceChecked}
              label={t('loaner.licenceChecked')}
              error={handOverErrors.licence}
              onChange={setHandOverLicenceChecked}
            />
            <div className='space-y-2'>
              <Label htmlFor='handover-damage'>{t('loaner.damageOut')}</Label>
              <textarea
                id='handover-damage'
                className='flex min-h-[100px] w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
                value={handOverDamageNotes}
                onChange={(event) => setHandOverDamageNotes(event.target.value)}
              />
            </div>
          </div>
          <DialogFooter className='gap-2 sm:gap-0'>
            <Button variant='outline' onClick={() => setHandOverBooking(null)}>
              {t('actions.cancel')}
            </Button>
            <Button className='h-11 px-6 text-base' onClick={handleHandOver} disabled={handOver.isPending}>
              {t('loaner.saveHandOver')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <LoanerExtendDialog booking={extendBooking} onClose={() => setExtendBooking(null)} />

      <LoanerReturnDialog booking={returnBooking} onClose={() => setReturnBooking(null)} />
    </div>
  )
}
