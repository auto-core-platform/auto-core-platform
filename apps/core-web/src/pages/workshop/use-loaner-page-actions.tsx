import type { Access } from '@/access/access'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Printer } from 'lucide-react'

import {
  getLoanerBookingCustomerLabel,
  type LoanerBooking,
  type LoanerBookingListResponse,
  type LoanerVehicle,
} from '@/api/loaner-vehicles'
import {
  ENTITY_ACTION_IDS,
  executeEntityAction,
  findEntityActionById,
  toDataTableContextActions,
} from '@/features/actions/entity-action'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import {
  createLoanerBookingActions,
  createLoanerFleetActions,
  LOANER_VEHICLE_SEARCH_PARAM,
  loanerBookingActionId,
  runCancelLoanerBooking,
  runMakeLoanerVehicleAvailable,
  runMarkLoanerNoShow,
  toLoanerBookingActionBooking,
  type LoanerActionContext,
  type LoanerBookingActionDefinition,
  type LoanerBookingsActionRecord,
  type LoanerFleetActionRecord,
  type LoanerVehicleDialogMode,
} from '@/features/actions/loaner-actions'

function toBookingsRecord(
  vehicleId: string,
  bookings: LoanerBooking[],
  vehicleStatus?: LoanerVehicle['status'],
): LoanerBookingsActionRecord {
  return {
    id: vehicleId,
    bookings: bookings.map((booking) => ({
      ...toLoanerBookingActionBooking(booking, getLoanerBookingCustomerLabel(booking)),
      vehicleStatus,
    })),
  }
}

function toFleetRef(vehicle: Pick<LoanerVehicle, 'id' | 'displayName' | 'status' | 'active'>) {
  return { id: vehicle.id, displayName: vehicle.displayName, status: vehicle.status, active: vehicle.active }
}

function collectKnownBookings(...lists: Array<LoanerBookingListResponse | undefined>): LoanerBooking[] {
  return lists.flatMap((list) => list?.data ?? [])
}

/** Add and book stay on the page; the correction sits on the vehicle's card, apart from the loan's "return". */
const FLEET_ROW_HIDDEN_ACTION_IDS: (string | undefined)[] = [
  ENTITY_ACTION_IDS.loanerVehicleAdd,
  ENTITY_ACTION_IDS.loanerVehicleBook,
  ENTITY_ACTION_IDS.loanerVehicleCorrectReturn,
  ENTITY_ACTION_IDS.loanerVehicleAddCharges,
  ENTITY_ACTION_IDS.loanerVehicleWhoHad,
]

type UseLoanerPageActionsOptions = {
  /** All bookings and the overdue ones, to find a booking by id. */
  bookingsData: LoanerBookingListResponse | undefined
  overdueData: LoanerBookingListResponse | undefined
  notPickedUpData: LoanerBookingListResponse | undefined
  selectedVehicleId: string | null
  /** Bookings of the selected vehicle (the timeline). */
  vehicleBookings: LoanerBooking[]
  /** The selected fleet vehicle, once the fleet loaded. */
  selectedVehicle: LoanerVehicle | undefined
  cancelBooking: (bookingId: string) => Promise<unknown>
  markNoShow: (bookingId: string) => Promise<unknown>
  updateVehicle: (input: { id: string; data: { status: 'AVAILABLE'; active: true } }) => Promise<unknown>
  openVehicleDialog: (mode: LoanerVehicleDialogMode, vehicleId: string) => void
  openAddVehicle: () => void
  openBooking: () => void
  openHandOver: (booking: LoanerBooking) => void
  openReturn: (booking: LoanerBooking) => void
  openExtend: (booking: LoanerBooking) => void
  openLinkOrder: (booking: LoanerBooking) => void
  openEdit: (booking: LoanerBooking) => void
  openContact: (booking: LoanerBooking) => void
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
  updateVehicle,
  openVehicleDialog,
  openAddVehicle,
  openBooking,
  openHandOver,
  openReturn,
  openExtend,
  openLinkOrder,
  openEdit,
  openContact,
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
    makeLoanerVehicleAvailable: (vehicleId) => runMakeLoanerVehicleAvailable(vehicleId, updateVehicle, t),
    page: {
      addVehicle: openAddVehicle,
      book: openBooking,
      openVehicleDialog,
      handOver: withBooking(openHandOver),
      return: withBooking(openReturn),
      extend: withBooking(openExtend),
      linkOrder: withBooking(openLinkOrder),
      edit: withBooking(openEdit),
      contact: withBooking(openContact),
    },
  }

  const fleetRecord: LoanerFleetActionRecord = { vehicle: selectedVehicle ? toFleetRef(selectedVehicle) : null }
  // A `?vehicle=` link waits until that vehicle is selected, so "book" runs for the right one.
  const requestedVehicleId = searchParams.get(LOANER_VEHICLE_SEARCH_PARAM)
  const fleetRecordReady = !requestedVehicleId || selectedVehicle?.id === requestedVehicleId
  useRegistryActionParam(fleetActions, fleetRecordReady ? fleetRecord : null, runContext, access)
  useRegistryActionParam(
    bookingActions,
    // Waits for the bookings, so a `?action=loanerBooking.*` link finds its booking.
    selectedVehicleId && bookingsData ? toBookingsRecord(selectedVehicleId, vehicleBookings, selectedVehicle?.status) : null,
    runContext,
    access,
  )

  const loanRowActions = (vehicleId: string) => {
    const loan = collectKnownBookings(bookingsData).find(
      (booking) => booking.loanerVehicleId === vehicleId && booking.status === 'HANDED_OVER',
    )
    if (!loan) return []
    const record = toBookingsRecord(vehicleId, [loan])
    return [
      { parentId: ENTITY_ACTION_IDS.loanerBookingReturn, label: t('loaner.return') },
      { parentId: ENTITY_ACTION_IDS.loanerBookingExtend, label: t('loaner.extend') },
    ].flatMap(({ parentId, label }) => {
      const id = loanerBookingActionId(parentId, loan.id)
      const action = findEntityActionById(bookingActions, id, record, runContext)
      if (!action || !action.isAllowed(access) || !action.isEnabled(record)) return []
      return [{ id, label, onClick: () => executeEntityAction(action, record, runContext) }]
    })
  }

  return {
    /** The "..." and right-click menu of one fleet row (manage actions only). */
    getFleetRowActions: <TRow extends Pick<LoanerVehicle, 'id' | 'displayName' | 'status' | 'active'>>(row: TRow) =>
      toDataTableContextActions(fleetActions, access, { vehicle: toFleetRef(row) }, runContext)
        .filter((action) => !FLEET_ROW_HIDDEN_ACTION_IDS.includes(action.id))
        .map((action) => ({ ...action, onClick: () => action.onClick({ vehicle: toFleetRef(row) }) })),
    /** Return and extend of the vehicle's loan in progress, in its row menu: a car out is never without a way back. */
    getLoanRowActions: (vehicleId: string) => loanRowActions(vehicleId),
    fleetButtonProps: { definitions: fleetActions, record: fleetRecord, runContext, access },
    bookingButtonProps: (booking: LoanerBooking): LoanerBookingButtonProps => ({
      definitions: bookingActions,
      record: toBookingsRecord(
        booking.loanerVehicleId,
        [booking],
        selectedVehicle?.id === booking.loanerVehicleId ? selectedVehicle.status : undefined,
      ),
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
        actionId={idFor(ENTITY_ACTION_IDS.loanerBookingContact)}
        variant='outline'
        label={t('loaner.contact.action')}
      />
      <RegistryActionByIdButton
        {...buttonProps}
        actionId={idFor(ENTITY_ACTION_IDS.loanerBookingEdit)}
        variant='outline'
        label={t('loaner.edit')}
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
        actionId={idFor(ENTITY_ACTION_IDS.loanerBookingLinkOrder)}
        variant='outline'
        label={t('loaner.linkOrder.open')}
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
