import { describe, expect, it, vi } from 'vitest'

import { activeOrderToastOptions } from './use-accept-flow'

const conflict = (code: string, extra: Record<string, unknown> = {}) => ({
  response: { status: 409, data: { statusCode: 409, code, message: 'x', ...extra } },
})

describe('activeOrderToastOptions (AUT-1893)', () => {
  it.each([
    ['VEHICLE_HAS_ACTIVE_ORDER', 'order-1'],
    ['ONLINE_BOOKING_REQUEST_ACCEPTED', 'order-2'],
  ])('%s with an order id offers a link to that order', (code, orderId) => {
    const navigate = vi.fn()
    const options = activeOrderToastOptions(conflict(code, { orderId }), 'Auftrag öffnen', navigate)
    expect(options?.action.label).toBe('Auftrag öffnen')
    options?.action.onClick()
    expect(navigate).toHaveBeenCalledWith(`/workshop/orders/${orderId}`)
  })

  it.each([
    ['another code', conflict('ONLINE_BOOKING_REQUEST_EXPIRED', { orderId: 'order-3' })],
    ['a missing order id', conflict('ONLINE_BOOKING_REQUEST_ACCEPTED')],
    ['no error body', new Error('boom')],
  ])('offers no link for %s', (_name, error) => {
    expect(activeOrderToastOptions(error, 'Auftrag öffnen', vi.fn())).toBeUndefined()
  })
})
