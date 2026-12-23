import { describe, expect, it } from 'vitest'
import { activeWorkshopOrderQuickFilter, allViewWorkshopOrderQuery, resolveWorkshopOrderDays, resolveWorkshopOrderQuickFilter } from './workshop-order-filters'

describe('resolveWorkshopOrderDays', () => {
  it('WHEN a schedule filter holds today or tomorrow THEN it becomes a Vienna-midnight instant, other filters stay', () => {
    const resolved = resolveWorkshopOrderDays({
      page: 1,
      pageSize: 10,
      filters: [
        { field: 'scheduled_from', value: 'today' },
        { field: 'scheduled_before', value: 'tomorrow' },
        { field: 'statuses', value: 'today' },
      ],
    }, '2026-12-20')
    const [from, before, statuses] = resolved.filters
    expect(from.value).toBe('2026-12-19T23:00:00.000Z')
    expect(before.value).toBe('2026-12-20T23:00:00.000Z')
    expect(statuses.value).toBe('today')
  })
})

describe('workshop day filter (AUT-2872)', () => {
  const query = (filters: { field: string; value: string }[]) => ({ page: 1, pageSize: 10, filters })

  it('WHEN the link says today THEN the API gets the site date, not an instant', () => {
    expect(resolveWorkshopOrderDays(query([{ field: 'workshop_day', value: 'today' }]), '2026-12-20').filters).toEqual([
      { field: 'workshop_day', value: '2026-12-20' },
    ])
  })

  it('WHEN the dashboard link is opened THEN no quick filter narrows it and "all" drops the day', () => {
    const linked = query([
      { field: 'statuses', value: 'SCHEDULED,INTAKE,IN_PROGRESS' },
      { field: 'workshop_day', value: 'today' },
    ])
    expect(activeWorkshopOrderQuickFilter(linked.filters)).toBeUndefined()
    expect(resolveWorkshopOrderQuickFilter(linked).filters).toEqual(linked.filters)
    expect(allViewWorkshopOrderQuery(linked).filters).toEqual([])
  })
})

describe('resolveWorkshopOrderQuickFilter (AUT-2034)', () => {
  const OPEN = 'SCHEDULED,INTAKE,IN_PROGRESS'
  const resolve = (filters: { field: string; value: string }[]) =>
    resolveWorkshopOrderQuickFilter({ page: 1, pageSize: 10, filters }).filters

  it.each([
    ['no status filter: open orders', [], [{ field: 'statuses', value: OPEN }]],
    ['an unknown value: open orders', [{ field: 'status', value: 'bogus' }], [{ field: 'statuses', value: OPEN }]],
    [
      'today: open orders scheduled today',
      [{ field: 'status', value: 'today' }],
      [
        { field: 'statuses', value: OPEN },
        { field: 'scheduled_from', value: 'today' },
        { field: 'scheduled_before', value: 'tomorrow' },
      ],
    ],
    [
      'waiting: open orders with a waiting task',
      [{ field: 'status', value: 'waiting' }],
      [
        { field: 'statuses', value: OPEN },
        { field: 'waiting_tasks', value: 'true' },
      ],
    ],
    ['pickup: the shared pickup rule of the API, no status list', [{ field: 'status', value: 'pickup' }], [{ field: 'pickup_ready', value: 'true' }]],
    ['ready: completed orders only', [{ field: 'status', value: 'ready' }], [{ field: 'statuses', value: 'COMPLETED' }]],
    ['all: no restriction', [{ field: 'status', value: 'all' }], []],
    ['an order status (donut drill-down): exactly that status', [{ field: 'status', value: 'INVOICED' }], [{ field: 'statuses', value: 'INVOICED' }]],
    ['explicit statuses (dashboard link): unchanged', [{ field: 'statuses', value: 'COMPLETED' }], [{ field: 'statuses', value: 'COMPLETED' }]],
    [
      'explicit statuses win over a quick filter',
      [{ field: 'status', value: 'all' }, { field: 'statuses', value: 'COMPLETED' }],
      [{ field: 'statuses', value: 'COMPLETED' }],
    ],
    [
      'the KVA state stays next to the default',
      [{ field: 'estimate_state', value: 'PENDING' }],
      [{ field: 'estimate_state', value: 'PENDING' }, { field: 'statuses', value: OPEN }],
    ],
  ])('WHEN the URL has %s', (_name, filters, expected) => {
    expect(resolve(filters)).toEqual(expected)
  })
})

describe('activeWorkshopOrderQuickFilter (AUT-2034)', () => {
  it.each([
    ['nothing in the URL', [], 'open'],
    ['filter_status=waiting', [{ field: 'status', value: 'waiting' }], 'waiting'],
    ['an order status', [{ field: 'status', value: 'COMPLETED' }], undefined],
    ['explicit statuses', [{ field: 'statuses', value: 'COMPLETED' }], undefined],
    ['an explicit schedule', [{ field: 'scheduled_before', value: 'today' }], undefined],
  ])('WHEN the URL has %s THEN the pressed toggle is %s', (_name, filters, expected) => {
    expect(activeWorkshopOrderQuickFilter(filters)).toBe(expected)
  })
})

describe('allViewWorkshopOrderQuery (AUT-4021)', () => {
  it('drops the view restriction and keeps the search and other filters', () => {
    const query = allViewWorkshopOrderQuery({
      page: 1,
      pageSize: 10,
      search: 'Leitner',
      filters: [
        { field: 'status', value: 'ready' },
        { field: 'statuses', value: 'COMPLETED' },
        { field: 'estimate_state', value: 'PENDING' },
      ],
    })
    expect(query.search).toBe('Leitner')
    expect(query.filters).toEqual([{ field: 'estimate_state', value: 'PENDING' }])
  })
})
