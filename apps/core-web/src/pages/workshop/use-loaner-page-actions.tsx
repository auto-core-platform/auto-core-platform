import type { Access } from '@/access/access'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Printer } from 'lucide-react'

import {
  getLoanerBookingCustomerLabel,
  type LoanerBooking,
  type LoanerBookingListResponse,
} from '@/api/loaner-vehicles'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import {
  createLoanerBookingActions,
  createLoanerFleetActions,
  LOANER_VEHICLE_SEARCH_PARAM,
  loanerBookingActionId,
  runCancelLoanerBooking,
  runMarkLoanerNoShow,
  toLoanerBookingActionBooking,
  type LoanerActionContext,
  type LoanerBookingActionDefinition,
  type LoanerBookingsActionRecord,
  type LoanerFleetActionRecord,
} from '@/features/actions/loaner-actions'

function toBookingsRecord(vehicleId: string, bookings: LoanerBooking[]): LoanerBookingsActionRecord {
  return {
    id: vehicleId,
    bookings: bookings.map((booking) =>
      toLoanerBookingActionBooking(booking, getLoanerBookingCustomerLabel(booking)),
    ),
  }
}

function collectKnownBookings(...lists: Array<LoanerBookingListResponse | undefined>): LoanerBooking[] {
  return lists.flatMap((list) => list?.data ?? [])
}

type UseLoanerPageActionsOptions = {
  /** All bookings and the overdue ones, to find a booking by id. */
  bookingsData: LoanerBookingListResponse | undefined
  overdueData: LoanerBookingListResponse | undefined
  notPickedUpData: LoanerBookingListResponse | undefined
  selectedVehicleId: string | null
  /** Bookings of the selected vehicle (the timeline). */
  vehicleBookings: LoanerBooking[]
  /** The selected fleet vehicle, once the fleet loaded. */
  selectedVehicle: { id: string } | undefined
  cancelBooking: (bookingId: string) => Promise<unknown>
  markNoShow: (bookingId: string) => Promise<unknown>
  openAddVehicle: () => void
  openBooking: () => void
  openHandOver: (booking: LoanerBooking) => void
  openReturn: (booking: LoanerBooking) => void
  openExtend: (booking: LoanerBooking) => void
}

/**
 * The registry actions of the loaner page. Its buttons and Cmd+K (`?vehicle=<id>&action=<id>`) run the same
 * handlers; the dialogs open as before and cancel asks through the registry confirm.
 */
export function useLoanerPageActions({
  bookingsData,
  overdueData,
  notPickedUpData,
  selectedVehicleId,
  vehicleBookings,
  selectedVehicle,
  cancelBooking,
  markNoShow,
  openAddVehicle,
  openBooking,
  openHandOver,
  openReturn,
  openExtend,
}: UseLoanerPageActionsOptions) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const access = useActionAccess()
  const fleetActions = useMemo(() => createLoanerFleetActions(t), [t])
  const bookingActions = useMemo(() => createLoanerBookingActions(t), [t])

  const knownBookings = collectKnownBookings(bookingsData, overdueData, notPickedUpData)
  const withBooking = (open: (booking: LoanerBooking) => void) => (bookingId: string) => {
    const booking = knownBookings.find((candidate) => candidate.id === bookingId)
    if (booking) open(booking)
  }
  const runContext: LoanerActionContext = {
    navigate,
    cancelLoanerBooking: (bookingId) => runCancelLoanerBooking(bookingId, cancelBooking, t),
    markLoanerNoShow: (bookingId) => runMarkLoanerNoShow(bookingId, markNoShow, t),
    page: {
      addVehicle: openAddVehicle,
      book: openBooking,
      handOver: withBooking(openHandOver),
      return: withBooking(openReturn),
      extend: withBooking(openExtend),
    },
  }

  const fleetRecord: LoanerFleetActionRecord = { vehicle: selectedVehicle ? { id: selectedVehicle.id } : null }
  // A `?vehicle=` link waits until that vehicle is selected, so "book" runs for the right one.
  const requestedVehicleId = searchParams.get(LOANER_VEHICLE_SEARCH_PARAM)
  const fleetRecordReady = !requestedVehicleId || selectedVehicle?.id === requestedVehicleId
  useRegistryActionParam(fleetActions, fleetRecordReady ? fleetRecord : null, runContext, access)
  useRegistryActionParam(
    bookingActions,
    // Waits for the bookings, so a `?action=loanerBooking.*` link finds its booking.
    selectedVehicleId && bookingsData ? toBookingsRecord(selectedVehicleId, vehicleBookings) : null,
    runContext,
    access,
  )

  return {
    fleetButtonProps: { definitions: fleetActions, record: fleetRecord, runContext, access },
    bookingButtonProps: (booking: LoanerBooking): LoanerBookingButtonProps => ({
      definitions: bookingActions,
      record: toBookingsRecord(booking.loanerVehicleId, [booking]),
      runContext,
      access,
      showIcon: false,
      size: 'sm',
    }),
  }
}

export type LoanerBookingButtonProps = {
  definitions: LoanerBookingActionDefinition[]
  record: LoanerBookingsActionRecord
  runContext: LoanerActionContext
  access: Access
  showIcon: false
  size: 'sm'
}

/** Hand over, return, extend, protocol, no-show and cancel of one booking; each shows only in the states it applies to. */
export function LoanerBookingActionButtons({
  booking,
  buttonProps,
}: {
  booking: LoanerBooking
  buttonProps: LoanerBookingButtonProps
}) {
  const { t } = useTranslation('workshop')
  const idFor = (parentId: string) => loanerBookingActionId(parentId, booking.id)

  return (
    <div className='flex flex-wrap gap-2'>
      <RegistryActionByIdButton
        {...buttonProps}
        actionId={idFor(ENTITY_ACTION_IDS.loanerBookingHandOver)}
        variant='default'
        label={t('loaner.handOver')}
      />
      <RegistryActionByIdButton
        {...buttonProps}
        actionId={idFor(ENTITY_ACTION_IDS.loanerBookingReturn)}
        variant='default'
        label={t('loaner.return')}
      />
      <RegistryActionByIdButton
        {...buttonProps}
        actionId={idFor(ENTITY_ACTION_IDS.loanerBookingExtend)}
        variant='outline'
        label={t('loaner.extend')}
      />
      <RegistryActionByIdButton
        {...buttonProps}
        actionId={idFor(ENTITY_ACTION_IDS.loanerBookingProtocol)}
        variant='outline'
        showIcon
        icon={Printer}
        label={t('loaner.protocol')}
      />
      <RegistryActionByIdButton
        {...buttonProps}
        actionId={idFor(ENTITY_ACTION_IDS.loanerBookingNoShow)}
        variant='outline'
        label={t('loaner.noShow')}
      />
      <RegistryActionByIdButton
        {...buttonProps}
        actionId={idFor(ENTITY_ACTION_IDS.loanerBookingCancel)}
        variant='ghost'
        label={t('loaner.cancelBooking')}
      />
    </div>
  )
}
