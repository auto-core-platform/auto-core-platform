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
  runMarkLoanerNoShow,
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

  // Catches a booking action offered in a state the page hides it in (e.g. return before hand-over).
  it.each([
    [
      'RESERVED',
      [
        ENTITY_ACTION_IDS.loanerBookingHandOver,
        ENTITY_ACTION_IDS.loanerBookingNoShow,
        ENTITY_ACTION_IDS.loanerBookingCancel,
      ],
    ],
    ['HANDED_OVER', [ENTITY_ACTION_IDS.loanerBookingReturn, ENTITY_ACTION_IDS.loanerBookingExtend, ENTITY_ACTION_IDS.loanerBookingProtocol]],
    ['RETURNED', [ENTITY_ACTION_IDS.loanerBookingProtocol]],
    ['CANCELLED', []],
  ] as const)('offers the page buttons of a %s booking', (status, offered) => {
    const enabled = bookingActions.filter((action) => action.isEnabled(recordOf(status))).map((action) => action.id)
    expect(enabled).toEqual(offered)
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
})
