import { describe, expect, it } from 'vitest'
import { activeWorkshopOrderQuickFilter, allViewWorkshopOrderQuery, resolveWorkshopOrderDays, resolveWorkshopOrderQuickFilter, unpressedWorkshopOrderFilters } from './workshop-order-filters'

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

describe('resolveWorkshopOrderDays due filter (AUT-4022)', () => {
  it('WHEN due_before holds tomorrow THEN it becomes the next Vienna midnight', () => {
    const resolved = resolveWorkshopOrderDays({ page: 1, pageSize: 10, filters: [{ field: 'due_before', value: 'tomorrow' }] }, '2026-12-20')
    expect(resolved.filters[0].value).toBe('2026-12-20T23:00:00.000Z')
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
      'today: open orders planned or promised up to the end of today (AUT-4022)',
      [{ field: 'status', value: 'today' }],
      [
        { field: 'statuses', value: OPEN },
        { field: 'due_before', value: 'tomorrow' },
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
    ['an order status a quick filter covers', [{ field: 'status', value: 'COMPLETED' }], 'ready'],
    ['an order status without a quick filter', [{ field: 'status', value: 'INVOICED' }], undefined],
    ['explicit statuses of a stored widget', [{ field: 'statuses', value: 'COMPLETED' }], 'ready'],
    ['explicit open statuses in another order', [{ field: 'statuses', value: 'IN_PROGRESS,SCHEDULED,INTAKE' }], 'open'],
    [
      'the "due today" filters',
      [
        { field: 'statuses', value: 'SCHEDULED,INTAKE,IN_PROGRESS' },
        { field: 'due_before', value: 'tomorrow' },
      ],
      'today',
    ],
    [
      // AUT-4022: "due today" also lists overdue orders and pickups, so it no longer stands for this link.
      'a "planned today" link',
      [
        { field: 'statuses', value: 'SCHEDULED,INTAKE,IN_PROGRESS' },
        { field: 'scheduled_from', value: 'today' },
        { field: 'scheduled_before', value: 'tomorrow' },
      ],
      undefined,
    ],
    ['statuses no quick filter has', [{ field: 'statuses', value: 'CANCELLED' }], undefined],
    ['an explicit schedule', [{ field: 'scheduled_before', value: 'today' }], undefined],
  ])('WHEN the URL has %s THEN the pressed toggle is %s', (_name, filters, expected) => {
    expect(activeWorkshopOrderQuickFilter(filters)).toBe(expected)
  })
})

describe('unpressedWorkshopOrderFilters (AUT-2869)', () => {
  const fields = (filters: { field: string; value: string }[]) => unpressedWorkshopOrderFilters(filters).map((filter) => filter.field)

  it.each([
    ['nothing', [], []],
    ['a quick filter', [{ field: 'status', value: 'waiting' }], []],
    ['statuses a quick filter covers', [{ field: 'statuses', value: 'COMPLETED' }], []],
    ['an order status', [{ field: 'status', value: 'INVOICED' }], ['status']],
    ['the overdue link', [{ field: 'statuses', value: 'SCHEDULED,INTAKE,IN_PROGRESS' }, { field: 'scheduled_before', value: 'today' }], ['statuses', 'scheduled_before']],
    ['the orders-by-status link', [{ field: 'statuses', value: 'SCHEDULED,INTAKE,IN_PROGRESS,COMPLETED' }], ['statuses']],
    ['an ignored status next to explicit statuses', [{ field: 'status', value: 'all' }, { field: 'statuses', value: 'CANCELLED' }], ['statuses']],
    ['a customer next to the open view', [{ field: 'customer_id', value: 'c-1' }], ['customer_id']],
    ['an unknown filter', [{ field: 'colour', value: 'red' }], ['colour']],
  ])('WHEN the URL has %s THEN exactly its unshown filters are marked', (_name, filters, expected) => {
    expect(fields(filters)).toEqual(expected)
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
