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
  it('lists only requests without a bay row when the grid has bay rows', () => {
    expect(onlineRequestsOutsideGrid(requests, [{ id: 'bay-1' }], true)).toEqual([requests[1]])
  })

  it('lists all requests when the rows are mechanics', () => {
    expect(onlineRequestsOutsideGrid(requests, [{ id: 'bay-1' }], false)).toEqual(requests)
  })
})
