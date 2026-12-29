import type { TFunction } from 'i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'

import { accessForRole } from '@/access/test-access'
import { requestEntityActionConfirm } from './action-confirm-host'
import { ENTITY_ACTION_IDS, executeEntityAction, findEntityActionById } from './entity-action'
import {
  createLoanerBookingActions,
  createLoanerFleetActions,
  loanerBookingActionId,
  runCancelLoanerBooking,
  runMakeLoanerVehicleAvailable,
  runMarkLoanerNoShow,
  toLoanerBookingActionBooking,
  type LoanerActionContext,
  type LoanerBookingActionBooking,
  type LoanerBookingsActionRecord,
} from './loaner-actions'

vi.mock('./action-confirm-host', () => ({ requestEntityActionConfirm: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const t = ((key: string, opts?: Record<string, unknown>) =>
  opts ? `${key}:${JSON.stringify(opts)}` : key) as unknown as TFunction<'workshop'>
const bookingActions = createLoanerBookingActions(t)
const fleetActions = createLoanerFleetActions(t)

function booking(status: LoanerBookingActionBooking['status']): LoanerBookingActionBooking {
  return {
    id: `booking-${status}`,
    status,
    plannedFrom: '2026-12-01T07:00:00.000Z',
    plannedTo: '2026-12-02T16:00:00.000Z',
    loanerVehicleId: 'loaner-1',
    customerLabel: 'Alex Example',
  }
}

function recordOf(status: LoanerBookingActionBooking['status']): LoanerBookingsActionRecord {
  return { id: 'loaner-1', bookings: [booking(status)] }
}

function find(parentId: string, status: LoanerBookingActionBooking['status'], context: LoanerActionContext) {
  return findEntityActionById(
    bookingActions,
    loanerBookingActionId(parentId, `booking-${status}`),
    recordOf(status),
    context,
  )
}

describe('loaner registry actions', () => {
  afterEach(() => vi.mocked(requestEntityActionConfirm).mockClear())

  it('offers no hand-over for a reserved booking while the vehicle is in preparation (AUT-2018)', () => {
    const inPreparation = { id: 'loaner-1', bookings: [{ ...booking('RESERVED'), vehicleStatus: 'PREPARATION' as const }] }
    const handOver = bookingActions.find((action) => action.id === ENTITY_ACTION_IDS.loanerBookingHandOver)
    expect(handOver?.isEnabled(inPreparation)).toBe(false)
    expect(handOver?.isEnabled(recordOf('RESERVED'))).toBe(true)
  })

  it('maps the vehicle status of a work order loaner summary so the hand-over stays hidden there too (AUT-2018)', () => {
    const summary = { ...booking('RESERVED'), loanerVehicleStatus: 'PREPARATION' as const }
    const record = { id: 'loaner-1', bookings: [toLoanerBookingActionBooking(summary, 'Alex Example')] }
    const handOver = bookingActions.find((action) => action.id === ENTITY_ACTION_IDS.loanerBookingHandOver)
    expect(record.bookings[0].vehicleStatus).toBe('PREPARATION')
    expect(handOver?.isEnabled(record)).toBe(false)
  })

  // Catches a booking action offered in a state the page hides it in (e.g. return before hand-over).
  it.each([
    [
      'RESERVED',
      [
        ENTITY_ACTION_IDS.loanerBookingHandOver,
        ENTITY_ACTION_IDS.loanerBookingEdit,
        ENTITY_ACTION_IDS.loanerBookingNoShow,
        ENTITY_ACTION_IDS.loanerBookingCancel,
        ENTITY_ACTION_IDS.loanerBookingContact,
      ],
    ],
    [
      'HANDED_OVER',
      [
        ENTITY_ACTION_IDS.loanerBookingReturn,
        ENTITY_ACTION_IDS.loanerBookingExtend,
        ENTITY_ACTION_IDS.loanerBookingLinkOrder,
        ENTITY_ACTION_IDS.loanerBookingProtocol,
        ENTITY_ACTION_IDS.loanerBookingContact,
      ],
    ],
    ['RETURNED', [ENTITY_ACTION_IDS.loanerBookingProtocol]],
    ['CANCELLED', []],
  ] as const)('offers the page buttons of a %s booking', (status, offered) => {
    const enabled = bookingActions.filter((action) => action.isEnabled(recordOf(status))).map((action) => action.id)
    expect(enabled).toEqual(offered)
  })

  it('records a call on the page and falls back to the loaner page from Cmd+K (AUT-3999)', () => {
    const contact = vi.fn()
    const navigate = vi.fn()
    const onPage = find(ENTITY_ACTION_IDS.loanerBookingContact, 'RESERVED', { navigate, page: { contact } })
    executeEntityAction(onPage!, recordOf('RESERVED'), { navigate, page: { contact } })
    expect(contact).toHaveBeenCalledWith('booking-RESERVED')

    const fromPalette = find(ENTITY_ACTION_IDS.loanerBookingContact, 'HANDED_OVER', { navigate })
    executeEntityAction(fromPalette!, recordOf('HANDED_OVER'), { navigate })
    expect(navigate).toHaveBeenCalledWith(expect.stringContaining('loanerBooking.contact'))
  })

  it('opens the extend dialog from the page and falls back to the loaner page from Cmd+K', () => {
    const extend = vi.fn()
    const navigate = vi.fn()
    const onPage = find(ENTITY_ACTION_IDS.loanerBookingExtend, 'HANDED_OVER', { navigate, page: { extend } })
    executeEntityAction(onPage!, recordOf('HANDED_OVER'), { navigate, page: { extend } })
    expect(extend).toHaveBeenCalledWith('booking-HANDED_OVER')

    const palette = find(ENTITY_ACTION_IDS.loanerBookingExtend, 'HANDED_OVER', { navigate })
    executeEntityAction(palette!, recordOf('HANDED_OVER'), { navigate })
    expect(navigate).toHaveBeenCalledWith(
      expect.stringContaining('action=loanerBooking.extend.bookingHANDEDOVER'),
    )
  })

  it('cancels only after the shared confirmation, from the page and from Cmd+K alike', () => {
    const cancelLoanerBooking = vi.fn()
    const context: LoanerActionContext = { navigate: vi.fn(), cancelLoanerBooking }
    const cancel = find(ENTITY_ACTION_IDS.loanerBookingCancel, 'RESERVED', context)
    expect(cancel?.destructive).toBe(true)

    executeEntityAction(cancel!, recordOf('RESERVED'), context)
    expect(cancelLoanerBooking).not.toHaveBeenCalled()
    const request = vi.mocked(requestEntityActionConfirm).mock.calls[0]![0]
    expect(request.description).toContain('Alex Example')

    request.onConfirm()
    expect(cancelLoanerBooking).toHaveBeenCalledWith('booking-RESERVED')
  })

  it('marks no-show only after the shared confirmation and only for reserved bookings', () => {
    const markLoanerNoShow = vi.fn()
    const context: LoanerActionContext = { navigate: vi.fn(), markLoanerNoShow }
    const noShow = find(ENTITY_ACTION_IDS.loanerBookingNoShow, 'RESERVED', context)
    expect(noShow?.destructive).toBe(true)

    executeEntityAction(noShow!, recordOf('RESERVED'), context)
    expect(markLoanerNoShow).not.toHaveBeenCalled()
    const request = vi.mocked(requestEntityActionConfirm).mock.calls[0]![0]
    expect(request.description).toContain('Alex Example')

    request.onConfirm()
    expect(markLoanerNoShow).toHaveBeenCalledWith('booking-RESERVED')
    expect(find(ENTITY_ACTION_IDS.loanerBookingNoShow, 'HANDED_OVER', context)).toBeNull()
  })

  it('offers no-show only once the planned pickup has passed (AUT-2350)', () => {
    const context: LoanerActionContext = { navigate: vi.fn(), markLoanerNoShow: vi.fn() }
    const future = { ...booking('RESERVED'), plannedFrom: new Date(Date.now() + 36 * 3_600_000).toISOString() }
    const record = { id: 'loaner-1', bookings: [future] }
    const childId = (parentId: string) => loanerBookingActionId(parentId, future.id)

    expect(findEntityActionById(bookingActions, childId(ENTITY_ACTION_IDS.loanerBookingNoShow), record, context)).toBeNull()
    expect(find(ENTITY_ACTION_IDS.loanerBookingNoShow, 'RESERVED', context)).not.toBeNull()
    // Cancel stays available for the future reservation.
    expect(findEntityActionById(bookingActions, childId(ENTITY_ACTION_IDS.loanerBookingCancel), record, context)).not.toBeNull()
  })

  it('opens the loaner page with ?action=loanerBooking.noShow from Cmd+K', () => {
    const navigate = vi.fn()
    const noShow = find(ENTITY_ACTION_IDS.loanerBookingNoShow, 'RESERVED', { navigate })
    executeEntityAction(noShow!, recordOf('RESERVED'), { navigate })
    expect(navigate).toHaveBeenCalledWith(
      '/workshop/loaner-vehicles?vehicle=loaner-1&action=loanerBooking.noShow.bookingRESERVED',
    )
  })

  it('toasts success or the error of a no-show', async () => {
    await runMarkLoanerNoShow('b1', vi.fn().mockResolvedValue({}), t)
    expect(toast.success).toHaveBeenCalledWith('loaner.toast.noShowRecorded')
    await runMarkLoanerNoShow('b1', vi.fn().mockRejectedValue(new Error('boom')), t)
    expect(toast.error).toHaveBeenCalledWith('loaner.toast.noShowFailed')
  })

  it('falls back to the loaner page with ?vehicle and ?action without double-confirming when cancelLoanerBooking is absent', () => {
    const navigate = vi.fn()
    const paletteContext: LoanerActionContext = { navigate }
    const cancel = find(ENTITY_ACTION_IDS.loanerBookingCancel, 'RESERVED', paletteContext)
    expect(cancel?.confirm).toBeUndefined()

    executeEntityAction(cancel!, recordOf('RESERVED'), paletteContext)
    expect(requestEntityActionConfirm).not.toHaveBeenCalled()
    expect(navigate).toHaveBeenCalledWith(
      '/workshop/loaner-vehicles?vehicle=loaner-1&action=loanerBooking.cancel.bookingRESERVED',
    )
  })

  it('opens the hand-over dialog on the page and the loaner page with ?vehicle and ?action from Cmd+K', () => {
    const navigate = vi.fn()
    const handOver = vi.fn()
    const pageContext: LoanerActionContext = { navigate, page: { handOver } }
    find(ENTITY_ACTION_IDS.loanerBookingHandOver, 'RESERVED', pageContext)?.run(recordOf('RESERVED'), pageContext)
    expect(handOver).toHaveBeenCalledWith('booking-RESERVED')

    const paletteContext: LoanerActionContext = { navigate }
    find(ENTITY_ACTION_IDS.loanerBookingHandOver, 'RESERVED', paletteContext)?.run(
      recordOf('RESERVED'),
      paletteContext,
    )
    expect(navigate).toHaveBeenCalledWith(
      '/workshop/loaner-vehicles?vehicle=loaner-1&action=loanerBooking.handOver.bookingRESERVED',
    )
  })

  it('books only for a selected fleet vehicle and withholds fleet actions from a technician', () => {
    const [add, book] = fleetActions
    expect(book?.isEnabled({ vehicle: null })).toBe(false)
    expect(book?.isEnabled({ vehicle: { id: 'loaner-1' } })).toBe(true)
    expect(add?.isEnabled({ vehicle: null })).toBe(true)
    expect(add?.isAllowed(accessForRole('TECH'))).toBe(false)
  })

  it('keeps a raw backend error message out of the cancel toast and shows the translated fallback', async () => {
    await runCancelLoanerBooking(
      'booking-RESERVED',
      async () => {
        throw new Error('BackendConstraintDetail42')
      },
      t,
    )
    expect(toast.error).toHaveBeenCalledWith('loaner.toast.cancelFailed')
    expect(String(vi.mocked(toast.error).mock.calls[0][0])).not.toContain('BackendConstraintDetail42')
  })

  describe('fleet vehicle maintenance actions', () => {
    const vehicle = (status: 'AVAILABLE' | 'ON_LOAN' | 'MAINTENANCE' | 'RETIRED' | 'PREPARATION', active = true) => ({
      vehicle: { id: 'loaner-1', displayName: 'Golf Ersatz', status, active },
    })
    const enabledIds = (record: ReturnType<typeof vehicle>) =>
      fleetActions.filter((action) => action.isEnabled(record)).map((action) => action.id)

    // Catches an action offered in a state the API or the workflow rejects (e.g. removing a car on loan).
    it.each([
      [
        'AVAILABLE',
        true,
        [
          ENTITY_ACTION_IDS.loanerVehicleAdd,
          ENTITY_ACTION_IDS.loanerVehicleBook,
          ENTITY_ACTION_IDS.loanerVehicleWhoHad,
          ENTITY_ACTION_IDS.loanerVehicleEdit,
          ENTITY_ACTION_IDS.loanerVehicleCorrectReturn,
          ENTITY_ACTION_IDS.loanerVehicleAddCharges,
          ENTITY_ACTION_IDS.loanerVehicleMaintenance,
          ENTITY_ACTION_IDS.loanerVehicleRetire,
          ENTITY_ACTION_IDS.loanerVehicleRemove,
        ],
      ],
      [
        'MAINTENANCE',
        true,
        [
          ENTITY_ACTION_IDS.loanerVehicleAdd,
          ENTITY_ACTION_IDS.loanerVehicleWhoHad,
          ENTITY_ACTION_IDS.loanerVehicleEdit,
          ENTITY_ACTION_IDS.loanerVehicleCorrectReturn,
          ENTITY_ACTION_IDS.loanerVehicleAddCharges,
          ENTITY_ACTION_IDS.loanerVehicleAvailable,
          ENTITY_ACTION_IDS.loanerVehicleRetire,
          ENTITY_ACTION_IDS.loanerVehicleRemove,
        ],
      ],
      [
        'PREPARATION',
        true,
        [
          ENTITY_ACTION_IDS.loanerVehicleAdd,
          ENTITY_ACTION_IDS.loanerVehicleBook,
          ENTITY_ACTION_IDS.loanerVehicleWhoHad,
          ENTITY_ACTION_IDS.loanerVehicleEdit,
          ENTITY_ACTION_IDS.loanerVehicleCorrectReturn,
          ENTITY_ACTION_IDS.loanerVehicleAddCharges,
          ENTITY_ACTION_IDS.loanerVehicleAvailable,
          ENTITY_ACTION_IDS.loanerVehicleRetire,
          ENTITY_ACTION_IDS.loanerVehicleRemove,
        ],
      ],
      [
        'ON_LOAN',
        true,
        [
          ENTITY_ACTION_IDS.loanerVehicleAdd,
          ENTITY_ACTION_IDS.loanerVehicleBook,
          ENTITY_ACTION_IDS.loanerVehicleWhoHad,
          ENTITY_ACTION_IDS.loanerVehicleEdit,
          ENTITY_ACTION_IDS.loanerVehicleCorrectReturn,
          ENTITY_ACTION_IDS.loanerVehicleAddCharges,
        ],
      ],
      [
        'RETIRED',
        false,
        [
          ENTITY_ACTION_IDS.loanerVehicleAdd,
          ENTITY_ACTION_IDS.loanerVehicleWhoHad,
          ENTITY_ACTION_IDS.loanerVehicleEdit,
          ENTITY_ACTION_IDS.loanerVehicleCorrectReturn,
          ENTITY_ACTION_IDS.loanerVehicleAddCharges,
          ENTITY_ACTION_IDS.loanerVehicleAvailable,
          ENTITY_ACTION_IDS.loanerVehicleRemove,
        ],
      ],
    ] as const)('offers the right actions for a %s vehicle (active: %s)', (status, active, expected) => {
      expect(enabledIds(vehicle(status, active))).toEqual(expected)
    })

    it('allows admin and service advisor, denies technician, accounting and demo', () => {
      const manage = fleetActions.filter((action) =>
        [
          ENTITY_ACTION_IDS.loanerVehicleEdit,
          ENTITY_ACTION_IDS.loanerVehicleCorrectReturn,
          ENTITY_ACTION_IDS.loanerVehicleAddCharges,
          ENTITY_ACTION_IDS.loanerVehicleMaintenance,
          ENTITY_ACTION_IDS.loanerVehicleAvailable,
          ENTITY_ACTION_IDS.loanerVehicleRetire,
          ENTITY_ACTION_IDS.loanerVehicleRemove,
        ].includes(action.id as never),
      )
      expect(manage).toHaveLength(7)
      for (const role of ['ADMIN', 'SALES'] as const) {
        expect(manage.every((action) => action.isAllowed(accessForRole(role)))).toBe(true)
      }
      for (const role of ['TECH', 'ACCOUNTING', 'DEMO'] as const) {
        expect(manage.some((action) => action.isAllowed(accessForRole(role)))).toBe(false)
      }
    })

    it('opens the who-had search with the selected vehicle preselected (AUT-3984)', () => {
      const navigate = vi.fn()
      const whoHad = fleetActions.find((action) => action.id === ENTITY_ACTION_IDS.loanerVehicleWhoHad)!

      executeEntityAction(whoHad, vehicle('ON_LOAN'), { navigate })
      expect(navigate).toHaveBeenCalledWith('/workshop/loaner-vehicles/who-had?vehicle=loaner-1')

      executeEntityAction(whoHad, { vehicle: null }, { navigate })
      expect(navigate).toHaveBeenLastCalledWith('/workshop/loaner-vehicles/who-had')
    })

    it('opens the vehicle dialog on the page and the loaner page with ?vehicle and ?action from Cmd+K', () => {
      const navigate = vi.fn()
      const openVehicleDialog = vi.fn()
      const maintenance = fleetActions.find((action) => action.id === ENTITY_ACTION_IDS.loanerVehicleMaintenance)!
      const pageContext: LoanerActionContext = { navigate, page: { openVehicleDialog } }
      executeEntityAction(maintenance, vehicle('AVAILABLE'), pageContext)
      expect(openVehicleDialog).toHaveBeenCalledWith('maintenance', 'loaner-1')

      executeEntityAction(maintenance, vehicle('AVAILABLE'), { navigate })
      expect(navigate).toHaveBeenCalledWith(
        '/workshop/loaner-vehicles?vehicle=loaner-1&action=loanerVehicle.maintenance',
      )
    })

    it('puts a vehicle back to bookable through the page mutation or via Cmd+K', () => {
      const makeLoanerVehicleAvailable = vi.fn()
      const navigate = vi.fn()
      const back = fleetActions.find((action) => action.id === ENTITY_ACTION_IDS.loanerVehicleAvailable)!
      executeEntityAction(back, vehicle('MAINTENANCE'), { navigate, makeLoanerVehicleAvailable })
      expect(makeLoanerVehicleAvailable).toHaveBeenCalledWith('loaner-1')
      executeEntityAction(back, vehicle('MAINTENANCE'), { navigate })
      expect(navigate).toHaveBeenCalledWith(
        '/workshop/loaner-vehicles?vehicle=loaner-1&action=loanerVehicle.available',
      )
    })

    it('toasts success or the translated error when putting a vehicle back', async () => {
      const update = vi.fn().mockResolvedValue({})
      await runMakeLoanerVehicleAvailable('loaner-1', update, t)
      expect(update).toHaveBeenCalledWith({ id: 'loaner-1', data: { status: 'AVAILABLE', active: true } })
      expect(toast.success).toHaveBeenCalledWith('loaner.toast.vehicleAvailable')
      await runMakeLoanerVehicleAvailable('loaner-1', vi.fn().mockRejectedValue(new Error('boom')), t)
      expect(toast.error).toHaveBeenCalledWith('loaner.toast.saveFailed')
    })
  })
})
