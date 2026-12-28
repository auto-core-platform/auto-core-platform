import { describe, expect, it } from 'vitest'
import type { BoardOrder } from '@/api/workshop'
import {
  countBoardToggleHits,
  filterCompletedBoardOrders,
  findMatchingBoardOrderIds,
  normalizeBoardSearchText,
} from './workshop-board-search'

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
const none = { dueToday: false, late: false, partsWaiting: false, customerWaiting: false, mechanicId: null }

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

  // AUT-3766: a no-show is late too, as its card says so; a planned start still ahead is not.
  it('late matches a missed start, of an accepted order and of a planned appointment', () => {
    const passed = { scheduledStartAt: '2026-06-10T10:00:00.000Z', scheduledEndAt: '2026-06-10T15:00:00.000Z' }
    const missed = order({ id: 'missed', status: 'INTAKE', ...passed })
    const noShow = order({ id: 'no-show', status: 'SCHEDULED', ...passed })
    const ahead = order({ id: 'ahead', status: 'SCHEDULED', scheduledStartAt: '2026-06-10T13:00:00.000Z' })
    expect(findMatchingBoardOrderIds([missed, noShow, ahead], { query: '', ...none, late: true }, NOW)).toEqual(
      new Set(['missed', 'no-show']),
    )
  })

  it('late never matches finished or invoiced orders', () => {
    const done = (['COMPLETED', 'INVOICED'] as const).map((status) => order({ ...clio, id: status, status }))
    expect(findMatchingBoardOrderIds([clio, ...done], { query: '', ...none, late: true }, NOW)).toEqual(
      new Set(['clio']),
    )
  })

  it('filters parts waiting and late, combined with the query', () => {
    expect(findMatchingBoardOrderIds(orders, { query: '', ...none, partsWaiting: true }, NOW)).toEqual(
      new Set(['clio']),
    )
    expect(findMatchingBoardOrderIds(orders, { query: '', ...none, late: true }, NOW)).toEqual(
      new Set(['clio']),
    )
    expect(findMatchingBoardOrderIds(orders, { query: 'Mustermann', ...none, partsWaiting: true }, NOW)).toEqual(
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
    const filters = { query: '', ...none, partsWaiting: true }
    expect(findMatchingBoardOrderIds([missing, clio, paused, ready], filters, NOW)).toEqual(
      new Set(['missing', 'clio', 'paused']),
    )
    expect(findMatchingBoardOrderIds([ready, other], filters, NOW)).toEqual(new Set())
  })
})

describe('customer and mechanic filters', () => {
  const task = (status: 'WAITING_CUSTOMER' | 'NOT_STARTED' | 'DONE', mechanicId: string | null) => ({
    id: `t-${status}-${mechanicId}`,
    title: 'x',
    status,
    mechanicId,
    lineItems: [],
  })

  it('customer matches a pending estimate and a pause for the customer', () => {
    const estimate = order({ id: 'estimate', estimateState: 'PENDING' })
    const paused = order({ id: 'paused', tasks: [task('WAITING_CUSTOMER', null)] })
    const found = findMatchingBoardOrderIds([estimate, paused, other], { query: '', ...none, customerWaiting: true }, NOW)
    expect(found).toEqual(new Set(['estimate', 'paused']))
  })

  it('mechanic matches the assigned orders and open tasks, not finished tasks', () => {
    const own = order({ id: 'own', mechanicId: 'm1' })
    const helping = order({ id: 'helping', mechanicId: 'm2', tasks: [task('NOT_STARTED', 'm1')] })
    const finished = order({ id: 'finished', mechanicId: 'm2', tasks: [task('DONE', 'm1')] })
    const found = findMatchingBoardOrderIds([own, helping, finished], { query: '', ...none, mechanicId: 'm1' }, NOW)
    expect(found).toEqual(new Set(['own', 'helping']))
  })

  it('counts what each button would show together with the other filters', () => {
    const filters = { query: '', ...none }
    expect(countBoardToggleHits(orders, filters, NOW)).toEqual({
      dueToday: 1,
      late: 1,
      partsWaiting: 1,
      customerWaiting: 0,
    })
    expect(countBoardToggleHits(orders, { ...filters, query: 'Mustermann' }, NOW)).toEqual({
      dueToday: 0,
      late: 0,
      partsWaiting: 0,
      customerWaiting: 0,
    })
  })
})

describe('filterCompletedBoardOrders', () => {
  const finished = [
    { orderNumber: 'WO-1', customer: null, vehicle: { plate: 'W-911PS' } },
    { orderNumber: 'WO-2', customer: null, vehicle: { plate: 'G-500AA' } },
  ]
  const unfiltered = { query: '', ...none }

  it('returns every order without a filter', () => {
    expect(filterCompletedBoardOrders(finished, unfiltered)).toBe(finished)
  })

  it('keeps only the orders matching the query, ignoring separators', () => {
    expect(filterCompletedBoardOrders(finished, { ...unfiltered, query: 'w911ps' })).toEqual([finished[0]])
  })

  it('matches nothing under a button or a mechanic', () => {
    expect(filterCompletedBoardOrders(finished, { ...unfiltered, partsWaiting: true })).toEqual([])
    expect(filterCompletedBoardOrders(finished, { ...unfiltered, late: true })).toEqual([])
    expect(filterCompletedBoardOrders(finished, { ...unfiltered, mechanicId: 'm1' })).toEqual([])
  })
})
