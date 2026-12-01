import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router-dom'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { formatDateTime } from '@/lib/format'
import { Plus, Printer } from 'lucide-react'
import { useAuthSession } from '@/api/auth-session'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import {
  createLoanerBookingActions,
  createLoanerFleetActions,
  LOANER_VEHICLE_SEARCH_PARAM,
  loanerBookingActionId,
  runCancelLoanerBooking,
  toLoanerBookingActionBooking,
  type LoanerActionContext,
  type LoanerBookingsActionRecord,
  type LoanerFleetActionRecord,
} from '@/features/actions/loaner-actions'
import { toast } from 'sonner'
import {
  useCancelLoanerBooking,
  useCreateLoanerBooking,
  useCreateLoanerVehicle,
  useHandOverLoanerBooking,
  useLoanerBookings,
  useLoanerFleet,
  useOverdueLoanerBookings,
  useReturnLoanerBooking,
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
import { Checkbox } from '@/components/ui/checkbox'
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
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { Empty, EmptyDescription } from '@/components/ui/empty'

type FleetRow = {
  id: string
  displayName: string
  vehicleLabel: string
  status: LoanerVehicle['status']
  active: boolean
}

function toLocalDateTimeInput(iso?: string) {
  if (!iso) {
    const now = new Date()
    now.setMinutes(now.getMinutes() - now.getTimezoneOffset())
    return now.toISOString().slice(0, 16)
  }
  const date = new Date(iso)
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset())
  return date.toISOString().slice(0, 16)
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
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { ...tableState } = useDataTableQuery({
    defaultPageSize: 25,
  })
  const { data: fleetData, isLoading: fleetLoading } = useLoanerFleet()
  const { data: overdueData } = useOverdueLoanerBookings()
  const { data: bookingsData } = useLoanerBookings()

  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null)
  const [addVehicleOpen, setAddVehicleOpen] = useState(false)
  const [bookingDialogOpen, setBookingDialogOpen] = useState(false)
  const [handOverBooking, setHandOverBooking] = useState<LoanerBooking | null>(null)
  const [returnBooking, setReturnBooking] = useState<LoanerBooking | null>(null)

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

  const [returnOdometer, setReturnOdometer] = useState('')
  const [returnFuel, setReturnFuel] = useState('')
  const [returnDamageNotes, setReturnDamageNotes] = useState('')

  const createVehicle = useCreateLoanerVehicle()
  const createBooking = useCreateLoanerBooking()
  const cancelBooking = useCancelLoanerBooking()
  const handOver = useHandOverLoanerBooking()
  const returnLoaner = useReturnLoanerBooking()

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
    return (fleetData?.data ?? []).map((vehicle) => ({
      id: vehicle.id,
      displayName: vehicle.displayName,
      vehicleLabel: fleetVehicleLabel(vehicle),
      status: vehicle.status,
      active: vehicle.active,
    }))
  }, [fleetData])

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
      toast.error(error instanceof Error ? error.message : t('loaner.toast.saveFailed'))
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
      toast.error(error instanceof Error ? error.message : t('loaner.toast.bookingFailed'))
    }
  }

  function validateHandOverInputs() {
    const odometer = Number(handOverOdometer)
    const fuel = Number(handOverFuel)
    if (!Number.isFinite(odometer) || odometer < 0) {
      toast.error(t('loaner.toast.odometerRequired'))
      return false
    }
    if (!Number.isFinite(fuel) || fuel < 0 || fuel > 100) {
      toast.error(t('loaner.toast.fuelRange'))
      return false
    }
    if (!handOverLicenceChecked) {
      toast.error(t('loaner.toast.licenceRequired'))
      return false
    }
    return true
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
      toast.error(error instanceof Error ? error.message : t('loaner.toast.handOverFailed'))
    }
  }

  function validateReturnInputs() {
    const odometer = Number(returnOdometer)
    const fuel = Number(returnFuel)
    if (!Number.isFinite(odometer) || odometer < 0) {
      toast.error(t('loaner.toast.odometerRequired'))
      return false
    }
    if (!Number.isFinite(fuel) || fuel < 0 || fuel > 100) {
      toast.error(t('loaner.toast.fuelRange'))
      return false
    }
    return true
  }

  async function handleReturn() {
    if (!returnBooking || !validateReturnInputs()) return
    try {
      await returnLoaner.mutateAsync({
        id: returnBooking.id,
        data: {
          odometerIn: Number(returnOdometer),
          fuelIn: Number(returnFuel),
          damageNotesIn: returnDamageNotes.trim() || undefined,
        },
      })
      toast.success(t('loaner.toast.returnSuccess'))
      setReturnBooking(null)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('loaner.toast.returnFailed'))
    }
  }

  function openHandOverDialog(booking: LoanerBooking) {
    setHandOverOdometer('')
    setHandOverFuel('')
    setHandOverLicenceChecked(false)
    setHandOverDamageNotes('')
    setHandOverBooking(booking)
  }

  function openReturnDialog(booking: LoanerBooking) {
    setReturnOdometer('')
    setReturnFuel('')
    setReturnDamageNotes('')
    setReturnBooking(booking)
  }

  const selectedVehicle = fleetData?.data?.find((v) => v.id === selectedVehicleId)

  // Page buttons and Cmd+K (`?action=<id>`) run the same registry actions; dialogs open as before.
  const role = useAuthSession()?.data?.activeRole
  const fleetActions = useMemo(() => createLoanerFleetActions(t), [t])
  const bookingActions = useMemo(() => createLoanerBookingActions(t), [t])
  const findBooking = (bookingId: string) =>
    [...(bookingsData?.data ?? []), ...(overdueData?.data ?? [])].find((booking) => booking.id === bookingId)
  const actionContext: LoanerActionContext = {
    navigate,
    cancelLoanerBooking: (bookingId) => runCancelLoanerBooking(bookingId, cancelBooking.mutateAsync, t),
    page: {
      addVehicle: () => setAddVehicleOpen(true),
      book: () => setBookingDialogOpen(true),
      handOver: (bookingId) => {
        const booking = findBooking(bookingId)
        if (booking) openHandOverDialog(booking)
      },
      return: (bookingId) => {
        const booking = findBooking(bookingId)
        if (booking) openReturnDialog(booking)
      },
    },
  }
  const toBookingsRecord = (vehicleId: string, bookings: LoanerBooking[]): LoanerBookingsActionRecord => ({
    id: vehicleId,
    bookings: bookings.map((booking) =>
      toLoanerBookingActionBooking(booking, getLoanerBookingCustomerLabel(booking)),
    ),
  })
  const requestedVehicleId = searchParams.get(LOANER_VEHICLE_SEARCH_PARAM)
  const fleetRecord: LoanerFleetActionRecord = { vehicle: selectedVehicle ? { id: selectedVehicle.id } : null }
  const fleetRecordReady = !fleetLoading && (!requestedVehicleId || Boolean(selectedVehicle))
  useRegistryActionParam(fleetActions, fleetRecordReady ? fleetRecord : null, actionContext, role)
  useRegistryActionParam(
    bookingActions,
    selectedVehicleId && bookingsData ? toBookingsRecord(selectedVehicleId, vehicleBookings) : null,
    actionContext,
    role,
  )
  const bookingButtonProps = (booking: LoanerBooking) => ({
    definitions: bookingActions,
    record: toBookingsRecord(booking.loanerVehicleId, [booking]),
    runContext: actionContext,
    role,
    showIcon: false,
    size: 'sm' as const,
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
          definitions={fleetActions}
          actionId={ENTITY_ACTION_IDS.loanerVehicleAdd}
          record={fleetRecord}
          runContext={actionContext}
          role={role}
          variant='default'
          icon={Plus}
          label={t('loaner.addVehicle')}
        />
      </div>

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
          <CardHeader className='flex flex-row items-center justify-between space-y-0'>
            <div>
              <CardTitle>{t('loaner.bookingsTitle', { name: selectedVehicle.displayName })}</CardTitle>
              <p className='text-sm text-muted-foreground'>{fleetVehicleLabel(selectedVehicle)}</p>
            </div>
            <RegistryActionByIdButton
              definitions={fleetActions}
              actionId={ENTITY_ACTION_IDS.loanerVehicleBook}
              record={fleetRecord}
              runContext={actionContext}
              role={role}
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
                            {t('loaner.workshopOrder', { id: booking.workshopOrderId })}
                          </p>
                        ) : null}
                      </div>
                      <div className='flex flex-wrap gap-2'>
                        <RegistryActionByIdButton
                          {...bookingButtonProps(booking)}
                          actionId={loanerBookingActionId(ENTITY_ACTION_IDS.loanerBookingHandOver, booking.id)}
                          variant='default'
                          label={t('loaner.handOver')}
                        />
                        <RegistryActionByIdButton
                          {...bookingButtonProps(booking)}
                          actionId={loanerBookingActionId(ENTITY_ACTION_IDS.loanerBookingReturn, booking.id)}
                          variant='default'
                          label={t('loaner.return')}
                        />
                        <RegistryActionByIdButton
                          {...bookingButtonProps(booking)}
                          actionId={loanerBookingActionId(ENTITY_ACTION_IDS.loanerBookingProtocol, booking.id)}
                          variant='outline'
                          showIcon
                          icon={Printer}
                          label={t('loaner.protocol')}
                        />
                        <RegistryActionByIdButton
                          {...bookingButtonProps(booking)}
                          actionId={loanerBookingActionId(ENTITY_ACTION_IDS.loanerBookingCancel, booking.id)}
                          variant='ghost'
                          label={t('loaner.cancelBooking')}
                        />
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>
      ) : null}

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
                <RegistryActionByIdButton
                  {...bookingButtonProps(booking)}
                  actionId={loanerBookingActionId(ENTITY_ACTION_IDS.loanerBookingReturn, booking.id)}
                  variant='outline'
                  label={t('loaner.return')}
                />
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
            <div className='space-y-2'>
              <Label htmlFor='handover-odometer'>{t('loaner.odometer')}</Label>
              <Input
                id='handover-odometer'
                type='number'
                className='h-12 text-lg'
                value={handOverOdometer}
                onChange={(event) => setHandOverOdometer(event.target.value)}
              />
            </div>
            <div className='space-y-2'>
              <Label htmlFor='handover-fuel'>{t('loaner.fuel')}</Label>
              <Input
                id='handover-fuel'
                type='number'
                className='h-12 text-lg'
                value={handOverFuel}
                onChange={(event) => setHandOverFuel(event.target.value)}
              />
            </div>
            <div className='flex items-center gap-3'>
              <Checkbox
                id='handover-licence'
                checked={handOverLicenceChecked}
                onCheckedChange={(checked) => setHandOverLicenceChecked(checked === true)}
              />
              <Label htmlFor='handover-licence' className='text-base'>
                {t('loaner.licenceChecked')}
              </Label>
            </div>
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

      <Dialog open={Boolean(returnBooking)} onOpenChange={(open) => !open && setReturnBooking(null)}>
        <DialogContent className='max-w-lg'>
          <DialogHeader>
            <DialogTitle>{t('loaner.returnTitle')}</DialogTitle>
          </DialogHeader>
          <div className='space-y-4'>
            <div className='space-y-2'>
              <Label htmlFor='return-odometer'>{t('loaner.odometer')}</Label>
              <Input
                id='return-odometer'
                type='number'
                className='h-12 text-lg'
                value={returnOdometer}
                onChange={(event) => setReturnOdometer(event.target.value)}
              />
            </div>
            <div className='space-y-2'>
              <Label htmlFor='return-fuel'>{t('loaner.fuel')}</Label>
              <Input
                id='return-fuel'
                type='number'
                className='h-12 text-lg'
                value={returnFuel}
                onChange={(event) => setReturnFuel(event.target.value)}
              />
            </div>
            <div className='space-y-2'>
              <Label htmlFor='return-damage'>{t('loaner.damageIn')}</Label>
              <textarea
                id='return-damage'
                className='flex min-h-[100px] w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
                value={returnDamageNotes}
                onChange={(event) => setReturnDamageNotes(event.target.value)}
              />
            </div>
          </div>
          <DialogFooter className='gap-2 sm:gap-0'>
            <Button variant='outline' onClick={() => setReturnBooking(null)}>
              {t('actions.cancel')}
            </Button>
            <Button className='h-11 px-6 text-base' onClick={handleReturn} disabled={returnLoaner.isPending}>
              {t('loaner.saveReturn')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
