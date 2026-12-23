import { describe, expect, it } from 'vitest'
import { loanerRangeForOrder } from './loaner-order-range'
import { toLocalDateTimeInput } from './loaner-datetime'

const NOW = new Date('2026-12-10T09:00:00.000Z')
const local = (iso: string) => toLocalDateTimeInput(iso)

describe('loanerRangeForOrder', () => {
  it('uses the appointment up to the planned completion', () => {
    const range = loanerRangeForOrder(
      { scheduledStartAt: '2026-12-11T07:00:00.000Z', scheduledEndAt: '2026-12-11T15:00:00.000Z' },
      NOW,
    )
    expect(range).toEqual({ from: local('2026-12-11T07:00:00.000Z'), to: local('2026-12-11T15:00:00.000Z') })
  })

  it('starts now when the order already runs', () => {
    const range = loanerRangeForOrder(
      { scheduled_start_at: '2026-12-09T07:00:00.000Z', scheduled_end_at: '2026-12-12T15:00:00.000Z' },
      NOW,
    )
    expect(range).toEqual({ from: local(NOW.toISOString()), to: local('2026-12-12T15:00:00.000Z') })
  })

  it('falls back to one day from now without a schedule or with an end in the past', () => {
    const expected = { from: local(NOW.toISOString()), to: local('2026-12-11T09:00:00.000Z') }
    expect(loanerRangeForOrder({}, NOW)).toEqual(expected)
    expect(
      loanerRangeForOrder({ scheduledStartAt: '2026-12-08T07:00:00.000Z', scheduledEndAt: '2026-12-09T07:00:00.000Z' }, NOW),
    ).toEqual(expected)
  })

  it('ends at the promised pickup, before the planned completion', () => {
    const range = loanerRangeForOrder(
      { scheduled_end_at: '2026-12-12T15:00:00.000Z', pickup_promised_at: '2026-12-11T16:00:00.000Z' },
      NOW,
    )
    expect(range).toEqual({ from: local(NOW.toISOString()), to: local('2026-12-11T16:00:00.000Z') })
  })

  it('ignores a promised pickup that is already over', () => {
    const range = loanerRangeForOrder(
      { scheduled_end_at: '2026-12-12T15:00:00.000Z', pickup_promised_at: '2026-12-09T16:00:00.000Z' },
      NOW,
    )
    expect(range.to).toBe(local('2026-12-12T15:00:00.000Z'))
  })
})
