import { describe, expect, it } from 'vitest'
import { resolveWorkshopOrderDays } from './workshop-order-filters'

describe('resolveWorkshopOrderDays', () => {
  it('WHEN a schedule filter holds today or tomorrow THEN it becomes a local-midnight instant, other filters stay', () => {
    const resolved = resolveWorkshopOrderDays({
      page: 1,
      pageSize: 10,
      filters: [
        { field: 'scheduled_from', value: 'today' },
        { field: 'scheduled_before', value: 'tomorrow' },
        { field: 'statuses', value: 'today' },
      ],
    })
    const [from, before, statuses] = resolved.filters
    expect(new Date(from.value).getHours()).toBe(0)
    expect(new Date(before.value).getTime()).toBeGreaterThan(new Date(from.value).getTime())
    expect(statuses.value).toBe('today')
  })
})
