import { describe, expect, it } from 'vitest'
import type { BoardOrder } from '@/api/workshop'
import { filterCompletedBoardOrders, findMatchingBoardOrderIds, normalizeBoardSearchText } from './workshop-board-search'

const NOW = Date.parse('2026-06-10T12:00:00.000Z')

function order(overrides: Partial<BoardOrder> & { id: string }): BoardOrder {
  return {
    orderNumber: 'WO-2026-0001',
    status: 'INTAKE',
    customer: { id: 'c', type: 'PRIVATE', firstName: 'Max', lastName: 'Mustermann' },
    vehicle: { id: 'v', make: 'Renault', model: 'Clio', year: 2020, plate: 'W-12345A' },
    partsStatus: 'NO_PARTS',
    tasks: [],
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-01T00:00:00.000Z',
    ...overrides,
  }
}

const clio = order({
  id: 'clio',
  orderNumber: 'WO-2026-0004',
  customer: { id: 'c2', type: 'PRIVATE', firstName: 'Anna', lastName: 'Pichler' },
  vehicle: { id: 'v2', make: 'Renault', model: 'Clio', year: 2021, plate: 'W-90UA' },
  partsStatus: 'WAITING',
  scheduledStartAt: '2026-06-10T07:00:00.000Z',
  scheduledEndAt: '2026-06-10T09:00:00.000Z',
})
const other = order({ id: 'other' })
const firm = order({
  id: 'firm',
  orderNumber: 'WO-2026-0007',
  customer: { id: 'c3', type: 'COMPANY', firstName: 'x', lastName: 'y', companyName: 'Müller & Söhne' },
})
const orders = [clio, other, firm]
const none = { partsWaiting: false, overdue: false }

describe('workshop board search', () => {
  it('normalizes plates, spaces and umlauts', () => {
    expect(normalizeBoardSearchText('W 90 UA')).toBe('w90ua')
    expect(normalizeBoardSearchText('Müller')).toBe('muller')
  })

  it.each(['W-90UA', 'w90ua', 'W 90 UA', 'Pichler', '0004'])('finds the Clio order for "%s"', (query) => {
    expect(findMatchingBoardOrderIds(orders, { query, ...none }, NOW)).toEqual(new Set(['clio']))
  })

  it('finds a company by name with umlaut-insensitive input', () => {
    expect(findMatchingBoardOrderIds(orders, { query: 'muller sohne', ...none }, NOW)).toEqual(new Set(['firm']))
  })

  it('returns null without any filter so nothing is dimmed', () => {
    expect(findMatchingBoardOrderIds(orders, { query: '  ', ...none }, NOW)).toBeNull()
  })

  it('returns an empty set when nothing matches', () => {
    expect(findMatchingBoardOrderIds(orders, { query: 'zzzz', ...none }, NOW)).toEqual(new Set())
  })

  it('overdue does not match a card that only missed its start', () => {
    const missedStart = order({
      id: 'missed',
      status: 'SCHEDULED',
      scheduledStartAt: '2026-06-10T10:00:00.000Z',
      scheduledEndAt: '2026-06-10T15:00:00.000Z',
    })
    expect(findMatchingBoardOrderIds([missedStart], { query: '', partsWaiting: false, overdue: true }, NOW)).toEqual(
      new Set(),
    )
  })

  it('overdue never matches finished or invoiced orders', () => {
    const done = (['COMPLETED', 'INVOICED'] as const).map((status) => order({ ...clio, id: status, status }))
    expect(findMatchingBoardOrderIds([clio, ...done], { query: '', partsWaiting: false, overdue: true }, NOW)).toEqual(
      new Set(['clio']),
    )
  })

  it('filters parts waiting and overdue, combined with the query', () => {
    expect(findMatchingBoardOrderIds(orders, { query: '', partsWaiting: true, overdue: false }, NOW)).toEqual(
      new Set(['clio']),
    )
    expect(findMatchingBoardOrderIds(orders, { query: '', partsWaiting: false, overdue: true }, NOW)).toEqual(
      new Set(['clio']),
    )
    expect(findMatchingBoardOrderIds(orders, { query: 'Mustermann', partsWaiting: true, overdue: false }, NOW)).toEqual(
      new Set(),
    )
  })

  it('parts waiting matches missing, not picked and paused for parts', () => {
    const missing = order({ id: 'missing', partsStatus: 'SHORTAGE' })
    const paused = order({
      id: 'paused',
      tasks: [{ id: 't', title: 'x', status: 'PAUSED', pauseReason: 'WAITING_PARTS', mechanicId: null, lineItems: [] }],
    })
    const ready = order({ id: 'ready', partsStatus: 'READY' })
    const filters = { query: '', partsWaiting: true, overdue: false }
    expect(findMatchingBoardOrderIds([missing, clio, paused, ready], filters, NOW)).toEqual(
      new Set(['missing', 'clio', 'paused']),
    )
    expect(findMatchingBoardOrderIds([ready, other], filters, NOW)).toEqual(new Set())
  })
})

describe('filterCompletedBoardOrders', () => {
  const finished = [
    { orderNumber: 'WO-1', customer: null, vehicle: { plate: 'W-911PS' } },
    { orderNumber: 'WO-2', customer: null, vehicle: { plate: 'G-500AA' } },
  ]
  const none = { query: '', partsWaiting: false, overdue: false }

  it('returns every order without a filter', () => {
    expect(filterCompletedBoardOrders(finished, none)).toBe(finished)
  })

  it('keeps only the orders matching the query, ignoring separators', () => {
    expect(filterCompletedBoardOrders(finished, { ...none, query: 'w911ps' })).toEqual([finished[0]])
  })

  it('matches nothing under parts waiting or overdue', () => {
    expect(filterCompletedBoardOrders(finished, { ...none, partsWaiting: true })).toEqual([])
    expect(filterCompletedBoardOrders(finished, { ...none, overdue: true })).toEqual([])
  })
})
