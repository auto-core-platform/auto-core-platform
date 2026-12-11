import { describe, expect, it } from 'vitest'
import { resolveWorkshopOrderDays, resolveWorkshopOrderQuickFilter } from './workshop-order-filters'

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

describe('resolveWorkshopOrderQuickFilter (AUT-2034)', () => {
  const resolve = (filters: { field: string; value: string }[]) =>
    resolveWorkshopOrderQuickFilter({ page: 1, pageSize: 10, filters }).filters
  const OPEN = 'SCHEDULED,INTAKE,IN_PROGRESS'

  it('WHEN no status filter is in the URL THEN the list defaults to open orders', () => {
    expect(resolve([])).toEqual([{ field: 'statuses', value: OPEN }])
  })

  it('WHEN the filter is "today" THEN open orders scheduled today are requested', () => {
    expect(resolve([{ field: 'status', value: 'today' }])).toEqual([
      { field: 'statuses', value: OPEN },
      { field: 'scheduled_from', value: 'today' },
      { field: 'scheduled_before', value: 'tomorrow' },
    ])
  })

  it('WHEN the filter is "waiting" THEN open orders with a waiting task are requested', () => {
    expect(resolve([{ field: 'status', value: 'waiting' }])).toEqual([
      { field: 'statuses', value: OPEN },
      { field: 'waiting_tasks', value: 'true' },
    ])
  })

  it('WHEN the filter is "ready" THEN only completed (not invoiced) orders are requested', () => {
    expect(resolve([{ field: 'status', value: 'ready' }])).toEqual([{ field: 'statuses', value: 'COMPLETED' }])
  })

  it('WHEN the filter is "all" THEN no status restriction is sent', () => {
    expect(resolve([{ field: 'status', value: 'all' }])).toEqual([])
  })

  it('WHEN the URL value is unknown THEN it falls back to open', () => {
    expect(resolve([{ field: 'status', value: 'bogus' }])).toEqual([{ field: 'statuses', value: OPEN }])
  })

  it('WHEN a dashboard link sets explicit API filters THEN the default does not narrow them', () => {
    const explicit = [{ field: 'statuses', value: 'COMPLETED' }]
    expect(resolve(explicit)).toEqual(explicit)
  })

  it('keeps other filters such as the KVA state next to the quick filter', () => {
    expect(resolve([{ field: 'estimate_state', value: 'PENDING' }])).toEqual([
      { field: 'estimate_state', value: 'PENDING' },
      { field: 'statuses', value: OPEN },
    ])
  })
})
