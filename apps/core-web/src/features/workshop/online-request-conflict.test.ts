import { describe, expect, it } from 'vitest'
import { heldByOnlineRequestId, onlineRequestHref } from './online-request-conflict'

const heldError = (extra: Record<string, unknown> = {}) => ({
  status: 409,
  data: { code: 'WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST', bookingRequestId: 'req-1', ...extra },
})

describe('online-request-conflict', () => {
  it('WHEN the 409 names an online request THEN its id is returned', () => {
    expect(heldByOnlineRequestId(heldError())).toBe('req-1')
  })

  it('WHEN the code differs or the id is missing THEN there is no request to link', () => {
    expect(heldByOnlineRequestId({ status: 409, data: { code: 'HTTP_409' } })).toBeNull()
    expect(heldByOnlineRequestId(heldError({ bookingRequestId: undefined }))).toBeNull()
    expect(
      heldByOnlineRequestId({ status: 409, data: { code: 'WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST_NO_DETAILS' } }),
    ).toBeNull()
  })

  it('WHEN the request is linked THEN the href opens the accept dialog of that request', () => {
    expect(onlineRequestHref('req-1')).toBe('/workshop/booking-requests?action=bookingRequest.accept.req1')
  })
})
