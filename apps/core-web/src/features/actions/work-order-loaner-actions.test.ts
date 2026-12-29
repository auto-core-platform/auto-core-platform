import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { executeEntityAction } from './entity-action'
import {
  createWorkOrderLoanerBookAction,
  createWorkOrderLoanerMatchPickupAction,
  hasOpenLoanerBooking,
  toWorkOrderLoanerRecord,
  type WorkOrderLoanerRecord,
} from './work-order-loaner-actions'

const t = ((key: string) => key) as unknown as TFunction<'workshop'>
const action = createWorkOrderLoanerBookAction(t)
const open: WorkOrderLoanerRecord = { id: 'order-1', status: 'IN_PROGRESS', customerId: 'customer-1', hasOpenLoaner: false }

describe('work order loaner booking action (AUT-2015)', () => {
  // WHEN the order is open and has a customer but no loaner THEN booking is offered.
  it('is enabled for an open order with a customer and no open loaner', () => {
    expect(action.isEnabled(open)).toBe(true)
  })

  // Anti-criterion: no second loaner on an order that already has one, none for completed, invoiced, cancelled or customer-less orders.
  it.each([
    ['an open loaner', { ...open, hasOpenLoaner: true }],
    ['a completed order', { ...open, status: 'COMPLETED' as const }],
    ['an invoiced order', { ...open, status: 'INVOICED' as const }],
    ['a cancelled order', { ...open, status: 'CANCELLED' as const }],
    ['no customer', { ...open, customerId: null }],
  ])('is not offered for %s', (_name, record) => {
    expect(action.isEnabled(record)).toBe(false)
  })

  // WHEN the order is SCHEDULED, INTAKE or IN_PROGRESS with a customer THEN booking stays enabled.
  it.each(['SCHEDULED', 'INTAKE', 'IN_PROGRESS'] as const)('is enabled for a %s order', (status) => {
    expect(action.isEnabled({ ...open, status })).toBe(true)
  })

  // Role matrix: booking follows the loaner booking create permission.
  it('follows the loaner booking create permission', () => {
    expect(action.isAllowed(accessForRole('SALES'))).toBe(true)
    expect(action.isAllowed(accessForRole('TECH'))).toBe(false)
  })

  it('runs the page handler, or opens the order with its action id from the palette', () => {
    const book = vi.fn()
    const navigate = vi.fn()
    executeEntityAction(action, open, { navigate, page: { book } })
    expect(book).toHaveBeenCalledOnce()
    expect(navigate).not.toHaveBeenCalled()

    executeEntityAction(action, open, { navigate })
    expect(navigate).toHaveBeenCalledWith('/workshop/orders/order-1?action=workOrder.loanerBook')
  })

  it('reads the order summary into the record', () => {
    const loanerBooking = { status: 'HANDED_OVER' } as never
    expect(toWorkOrderLoanerRecord({ id: 'o', status: 'SCHEDULED', customer_id: 'c', loanerBooking })).toEqual({
      id: 'o',
      status: 'SCHEDULED',
      customerId: 'c',
      hasOpenLoaner: true,
      loanerShortUntil: null,
    })
    expect(hasOpenLoanerBooking({ status: 'RETURNED' })).toBe(false)
    expect(hasOpenLoanerBooking(null)).toBe(false)
  })

  // AUT-4001: the palette and `?action=` run "extend to pickup" through this action.
  it('extends to the pickup only while the loaner is short, with the right to change bookings', () => {
    const match = createWorkOrderLoanerMatchPickupAction(t)
    expect(match.isEnabled({ ...open, loanerShortUntil: '2099-01-05T16:00:00.000Z' })).toBe(true)
    expect(match.isEnabled({ ...open, loanerShortUntil: null })).toBe(false)
    expect(match.isAllowed(accessForRole('TECH'))).toBe(false)
    const navigate = vi.fn()
    executeEntityAction(match, open, { navigate })
    expect(navigate).toHaveBeenCalledWith('/workshop/orders/order-1?action=workOrder.loanerMatchPickup')
  })
})
