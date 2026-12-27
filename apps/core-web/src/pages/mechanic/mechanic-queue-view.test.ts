// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { MechanicQueueItem } from '@/api/mechanic'
import { filterMechanicQueue, getMechanicQueuePartsReadiness, getMechanicQueueView } from './mechanic-queue-view'

const baseItem: MechanicQueueItem = {
  taskId: '22222222-2222-2222-2222-222222222222',
  taskTitle: 'Oil Change',
  taskStatus: 'NOT_STARTED',
  orderId: 'order-1',
  orderNumber: 'WO-2026-0001',
  reportedComplaint: null,
  hasWorkshopNote: false,
  vehicle: { id: 'v1', make: 'BMW', model: '320d', year: 2022, plate: 'W-TEST-1' },
  bay: null,
  sequence: 1,
  scheduledDate: null,
  hasOpenLaborEntry: false,
  laborStartedAt: null,
  partLines: [],
  updatedAt: '2026-04-28T10:00:00.000Z',
}

describe('filterMechanicQueue', () => {
  const items = [
    baseItem,
    {
      ...baseItem,
      taskId: '33333333-3333-3333-3333-333333333333',
      taskTitle: 'Brake pads',
      orderNumber: 'WO-2026-0099',
      vehicle: { ...baseItem.vehicle, plate: null, make: 'Audi', model: 'A4', year: 2019 },
    },
  ]

  it('returns all items when search is blank', () => {
    expect(filterMechanicQueue(items, '')).toEqual(items)
    expect(filterMechanicQueue(items, '   ')).toEqual(items)
  })

  it('matches case-insensitively with trimmed search', () => {
    expect(filterMechanicQueue(items, '  oil  ')).toEqual([items[0]])
    expect(filterMechanicQueue(items, 'WO-2026-0099')).toEqual([items[1]])
  })

  it('matches title, order number, plate and year make model', () => {
    expect(filterMechanicQueue(items, 'brake')).toEqual([items[1]])
    expect(filterMechanicQueue(items, 'w-test-1')).toEqual([items[0]])
    expect(filterMechanicQueue(items, '2019 audi a4')).toEqual([items[1]])
  })

  it('finds a plate regardless of spaces, hyphens and case', () => {
    const withPlate = [{ ...baseItem, vehicle: { ...baseItem.vehicle, plate: 'W-7741UA' } }]
    for (const q of ['W 7741 UA', 'w7741ua', 'W-7741-UA', '7741']) {
      expect(filterMechanicQueue(withPlate, q)).toEqual(withPlate)
    }
  })

  it('finds a task by vehicle and task words together (AUT-2320)', () => {
    const audi = { ...baseItem.vehicle, make: 'Audi', model: 'A4', plate: 'W-7741UA' }
    const clio = { ...baseItem.vehicle, make: 'Renault', model: 'Clio', plate: 'W-57A' }
    const rows = [
      { ...baseItem, taskTitle: 'Bremsbeläge vorne erneuern', vehicle: audi },
      { ...baseItem, taskId: 'x2', taskTitle: 'Klimaservice', orderNumber: 'WO-2026-0051', vehicle: clio },
    ]
    expect(filterMechanicQueue(rows, 'Audi Bremse')).toEqual([rows[0]])
    expect(filterMechanicQueue(rows, 'Clio Klima')).toEqual([rows[1]])
    expect(filterMechanicQueue(rows, '0051 57a')).toEqual([rows[1]])
    expect(filterMechanicQueue(rows, 'Audi Klima')).toEqual([])
  })

  it('handles a null plate safely', () => {
    expect(filterMechanicQueue(items, 'audi')).toEqual([items[1]])
  })
})

describe('getMechanicQueueView', () => {
  it('returns loading even when an error is present', () => {
    expect(
      getMechanicQueueView({
        isLoading: true,
        queueError: { response: { status: 500 } },
        itemCount: 0,
        hasSearch: false,
      }),
    ).toBe('loading')
  })

  it('returns identity-error for a 404 queue error', () => {
    expect(
      getMechanicQueueView({
        isLoading: false,
        queueError: { response: { status: 404 } },
        itemCount: 0,
        hasSearch: false,
      }),
    ).toBe('identity-error')
  })

  it('returns load-error for other queue errors', () => {
    expect(
      getMechanicQueueView({
        isLoading: false,
        queueError: { response: { status: 500 } },
        itemCount: 0,
        hasSearch: false,
      }),
    ).toBe('load-error')
  })

  it('returns no-results when filtered list is empty with active search', () => {
    expect(
      getMechanicQueueView({
        isLoading: false,
        queueError: null,
        itemCount: 0,
        hasSearch: true,
      }),
    ).toBe('no-results')
  })

  it('returns empty when there are no items and no search', () => {
    expect(
      getMechanicQueueView({
        isLoading: false,
        queueError: null,
        itemCount: 0,
        hasSearch: false,
      }),
    ).toBe('empty')
  })

  it('returns list when items are present', () => {
    expect(
      getMechanicQueueView({
        isLoading: false,
        queueError: null,
        itemCount: 3,
        hasSearch: false,
      }),
    ).toBe('list')
  })
})

describe('getMechanicQueuePartsReadiness', () => {
  type Status = 'REQUESTED' | 'PENDING_PICK' | 'STAGED' | 'CONSUMED' | 'CANCELLED' | null
  // Mirrors the API: pick/staging/request lines block completion, status-less free text does not.
  const line = (partExecutionStatus?: Status, blocksCompletion = partExecutionStatus === 'PENDING_PICK' || partExecutionStatus === 'REQUESTED') => ({
    id: Math.random().toString(),
    description: 'Part',
    qty: 1,
    partExecutionStatus,
    blocksCompletion,
  })
  const withLines = (partLines: ReturnType<typeof line>[]) => ({ ...baseItem, partLines })

  it('is none without part lines or with only cancelled lines', () => {
    expect(getMechanicQueuePartsReadiness(baseItem)).toEqual({ kind: 'none' })
    expect(getMechanicQueuePartsReadiness(withLines([line('CANCELLED')]))).toEqual({ kind: 'none' })
  })

  it('is ready when all lines are staged or consumed', () => {
    expect(getMechanicQueuePartsReadiness(withLines([line('STAGED'), line('CONSUMED')]))).toEqual({ kind: 'ready', toteCode: null })
  })

  it('names the tote while a staged line lies in it, not after everything was handed over', () => {
    const tote = { stagingToteCode: 'ZZ-TOTE-W1' }
    expect(getMechanicQueuePartsReadiness({ ...withLines([line('STAGED'), line('CONSUMED')]), ...tote })).toEqual({
      kind: 'ready',
      toteCode: 'ZZ-TOTE-W1',
    })
    expect(getMechanicQueuePartsReadiness({ ...withLines([line('CONSUMED')]), ...tote })).toEqual({
      kind: 'ready',
      toteCode: null,
    })
    expect(getMechanicQueuePartsReadiness({ ...withLines([line('PENDING_PICK'), line('STAGED')]), ...tote })).toEqual({
      kind: 'open',
      count: 1,
    })
  })

  it('counts only lines that block completion as open', () => {
    expect(
      getMechanicQueuePartsReadiness(withLines([line('PENDING_PICK'), line('REQUESTED'), line(null), line('STAGED'), line('CANCELLED')])),
    ).toEqual({ kind: 'open', count: 2 })
  })

  it('counts one blocking line out of three as one open part', () => {
    expect(getMechanicQueuePartsReadiness(withLines([line('PENDING_PICK'), line(null), line('STAGED', false)]))).toEqual({ kind: 'open', count: 1 })
  })

  it('is ready when a status-less free-text line sits next to staged or consumed lines', () => {
    expect(getMechanicQueuePartsReadiness(withLines([line('STAGED', true), line(null), line('CONSUMED')]))).toEqual({
      kind: 'ready',
      toteCode: null,
    })
    expect(getMechanicQueuePartsReadiness(withLines([line(null)]))).toEqual({ kind: 'ready', toteCode: null })
  })
})
