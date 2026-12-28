import { describe, expect, it } from 'vitest'
import { onlineRequestsOutsideGrid } from './online-requests-outside-grid'

const request = (requestId: string, bayId: string) => ({
  requestId,
  bayId,
  customerName: 'Klaus Kombi',
  start: '2026-08-21T06:00:00.000Z',
  end: '2026-08-21T08:00:00.000Z',
})
const requests = [request('req-1', 'bay-1'), request('req-2', 'bay-gone')]

describe('onlineRequestsOutsideGrid', () => {
  it.each([
    ['day', 'bay'],
    ['day', 'mechanic'],
    ['week', 'bay'],
  ] as const)('lists only requests without a bay row in the %s view with row mode %s', (viewMode, rowMode) => {
    expect(onlineRequestsOutsideGrid(requests, [{ id: 'bay-1' }], { viewMode, rowMode })).toEqual([requests[1]])
  })

  it('lists all requests when the week rows are mechanics', () => {
    expect(onlineRequestsOutsideGrid(requests, [{ id: 'bay-1' }], { viewMode: 'week', rowMode: 'mechanic' })).toEqual(requests)
  })
})
