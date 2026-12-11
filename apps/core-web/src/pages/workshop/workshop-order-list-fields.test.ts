import { describe, expect, it } from 'vitest'

import { isWorkshopOrderOverdue, workshopOrderNetTotal } from './workshop-order-list-fields'

const NOW = Date.parse('2026-12-11T10:00:00Z')
const HOUR = 3_600_000

describe('isWorkshopOrderOverdue', () => {
  it('marks an unstarted order whose start has passed', () => {
    expect(isWorkshopOrderOverdue({ status: 'SCHEDULED', scheduledStartAt: new Date(NOW - HOUR).toISOString() }, NOW)).toBe(true)
  })
  it('does not mark a future start or a missing appointment', () => {
    expect(isWorkshopOrderOverdue({ status: 'SCHEDULED', scheduledStartAt: new Date(NOW + HOUR).toISOString() }, NOW)).toBe(false)
    expect(isWorkshopOrderOverdue({ status: 'SCHEDULED' }, NOW)).toBe(false)
  })
  it('judges a running order by its end and ignores closed orders', () => {
    const start = new Date(NOW - 2 * HOUR).toISOString()
    const end = new Date(NOW + HOUR).toISOString()
    expect(isWorkshopOrderOverdue({ status: 'IN_PROGRESS', scheduledStartAt: start, scheduledEndAt: end }, NOW)).toBe(false)
    expect(isWorkshopOrderOverdue({ status: 'IN_PROGRESS', scheduledStartAt: start, scheduledEndAt: start }, NOW)).toBe(true)
    expect(isWorkshopOrderOverdue({ status: 'COMPLETED', scheduledStartAt: start }, NOW)).toBe(false)
  })
})

describe('workshopOrderNetTotal', () => {
  it('sums qty times unit price over all tasks, null without lines', () => {
    expect(workshopOrderNetTotal({ tasks: [] })).toBeNull()
    expect(
      workshopOrderNetTotal({
        tasks: [{ lineItems: [{ qty: 2, unitPrice: 10 }] }, { lineItems: [{ qty: 1, unitPrice: 5.5 }] }],
      } as never),
    ).toBe(25.5)
  })
})
