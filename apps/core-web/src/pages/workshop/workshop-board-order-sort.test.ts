import { describe, expect, it } from 'vitest'
import type { BoardOrder } from '@/api/workshop'
import { sortBoardOrders } from './workshop-board-order-sort'

const NOW = Date.parse('2026-12-07T09:30:00.000Z')

function order(id: string, patch: Partial<BoardOrder> = {}): BoardOrder {
  return {
    id,
    orderNumber: id,
    status: 'INTAKE',
    customer: null,
    vehicle: { id: 'v', make: 'Skoda', model: 'Octavia', year: 2020, plate: null },
    mechanicId: 'm1',
    bayId: null,
    stagingLocationId: null,
    partsStatus: 'NO_PARTS',
    tasks: [],
    createdAt: '',
    updatedAt: '',
    ...patch,
  }
}

function task(patch: Partial<BoardOrder['tasks'][number]>): BoardOrder['tasks'][number] {
  return { id: 't', title: 'T', status: 'NOT_STARTED', mechanicId: null, lineItems: [], ...patch }
}

const ids = (orders: BoardOrder[]) => sortBoardOrders(orders, NOW).map((o) => o.id)
const planned = (day: string) => ({ scheduledStartAt: `${day}T07:00:00.000Z`, scheduledEndAt: `${day}T09:00:00.000Z` })

describe('sortBoardOrders (AUT-3740, same order as the mechanic queue)', () => {
  it('orders running, urgent, overdue, by date, without a date', () => {
    expect(
      ids([
        order('none'),
        order('future', planned('2026-12-09')),
        order('overdue', planned('2026-12-06')),
        order('urgent', { priority: 'URGENT' }),
        order('running', { tasks: [task({ status: 'IN_PROGRESS', runningSince: '2026-12-07T09:00:00.000Z' })] }),
      ]),
    ).toEqual(['running', 'urgent', 'overdue', 'future', 'none'])
  })

  it('puts the newest running clock first', () => {
    const running = (at: string) => ({ tasks: [task({ status: 'IN_PROGRESS', runningSince: at })] })
    expect(
      ids([order('old', running('2026-12-07T07:00:00.000Z')), order('new', running('2026-12-07T09:00:00.000Z'))]),
    ).toEqual(['new', 'old'])
  })

  it('does not move a high priority order up', () => {
    expect(ids([order('high', { priority: 'HIGH', ...planned('2026-12-09') }), order('normal', planned('2026-12-08'))])).toEqual([
      'normal',
      'high',
    ])
  })

  it('counts a passed promise as overdue and uses the promise as deadline', () => {
    expect(
      ids([
        order('later', { pickupPromisedAt: '2026-12-07T15:00:00.000Z' }),
        order('sooner', { pickupPromisedAt: '2026-12-07T11:00:00.000Z' }),
        order('missed', { pickupPromisedAt: '2026-12-07T08:00:00.000Z' }),
      ]),
    ).toEqual(['missed', 'sooner', 'later'])
  })

  it('puts a timed deadline before a day without one, then interrupted before open', () => {
    const open = { scheduledStartAt: '2026-12-08T07:00:00.000Z' }
    expect(
      ids([
        order('open', open),
        order('paused', { ...open, tasks: [task({ status: 'PAUSED' })] }),
        order('timed', planned('2026-12-08')),
      ]),
    ).toEqual(['timed', 'paused', 'open'])
  })

  it('gives a finished order no urgent or overdue boost', () => {
    expect(
      ids([
        order('open', planned('2026-12-08')),
        order('done', { status: 'COMPLETED', priority: 'URGENT', ...planned('2026-12-09') }),
      ]),
    ).toEqual(['open', 'done'])
  })

  it('keeps the original order of equal orders and returns an empty list for none', () => {
    expect(ids([order('a'), order('b')])).toEqual(['a', 'b'])
    expect(ids([])).toEqual([])
  })
})
