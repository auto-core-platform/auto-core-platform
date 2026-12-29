import { describe, expect, it } from 'vitest'
import {
  buildQuickAssignTargets,
  buildWorkshopBoardColumns,
  buildWorkshopBoardStatusColumns,
  isWaitingOnParts,
  sortColumnsByPartsWait,
  isWaitingOrder,
  waitingReasonsOf,
} from './workshop-board-model'
import {
  WORKSHOP_BOARD_REASSIGN_COLUMN_ID,
  WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID,
} from './workshop-board-announcements'
import type { BoardOrder } from '@/api/workshop'

const order: BoardOrder = {
  id: 'o1',
  orderNumber: 'WO-1',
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
}

describe('workshop-board-model', () => {
  it('builds mechanic and bay assign targets', () => {
    const targets = buildQuickAssignTargets({
      mechanics: [{ id: 'm1', name: 'Alex', isActive: true, sortOrder: 1, role: 'MECHANIC', presenceStatus: 'NOT_PRESENT', presentSince: null, leaveUntil: null }],
      bays: [{ id: 'b1', name: 'Bay 1', isActive: true, sortOrder: 1 }],
    })
    expect(targets).toHaveLength(2)
    expect(targets[0]).toMatchObject({ kind: 'mechanic', id: 'm1' })
  })

  it('groups orders into resource columns and unassigned', () => {
    const columns = buildWorkshopBoardColumns(
      'mechanic',
      [{ id: 'm1', name: 'Alex' }],
      [order, { ...order, id: 'o2', mechanicId: null }],
      'Nicht zugewiesen',
      'Neu zuweisen',
    )
    expect(columns).toHaveLength(2)
    expect(columns[0].id).toBe(WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID)
    expect(columns[0].orders).toHaveLength(1)
    expect(columns[1].orders).toHaveLength(1)
  })

  it('sorts each column by planned start with unplanned orders last', () => {
    const columns = buildWorkshopBoardColumns(
      'mechanic',
      [{ id: 'm1', name: 'Alex' }],
      [
        { ...order, id: 'none' },
        { ...order, id: 'late', scheduledStartAt: '2026-12-08T07:00:00.000Z' },
        { ...order, id: 'early', scheduledStartAt: '2026-12-07T07:00:00.000Z' },
        { ...order, id: 'u-none', mechanicId: null },
        { ...order, id: 'u-early', mechanicId: null, scheduledStartAt: '2026-12-07T07:00:00.000Z' },
      ],
      'Nicht zugewiesen',
      'Neu zuweisen',
    )
    expect(columns[1].orders.map((o) => o.id)).toEqual(['early', 'late', 'none'])
    expect(columns[0].orders.map((o) => o.id)).toEqual(['u-early', 'u-none'])
  })

  it('puts orders on an unknown or inactive resource into a reassign column, in both views', () => {
    const orphan: BoardOrder = { ...order, id: 'o3', mechanicId: 'gone', bayId: 'gone-bay' }
    const all = [order, { ...order, id: 'o2', mechanicId: null }, orphan]

    const mech = buildWorkshopBoardColumns('mechanic', [{ id: 'm1', name: 'Alex' }], all, 'U', 'R')
    expect(mech[0].id).toBe(WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID)
    expect(mech[1]).toMatchObject({ id: WORKSHOP_BOARD_REASSIGN_COLUMN_ID, label: 'R' })
    expect(mech[1].orders.map((o) => o.id)).toEqual(['o3'])
    expect(mech.flatMap((c) => c.orders)).toHaveLength(all.length)

    const bay = buildWorkshopBoardColumns('bay', [{ id: 'b1', name: 'B1' }], all, 'U', 'R')
    expect(bay[0].id).toBe(WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID)
    expect(bay[1].id).toBe(WORKSHOP_BOARD_REASSIGN_COLUMN_ID)
    expect(bay[1].orders.map((o) => o.id)).toEqual(['o3'])
    expect(bay.flatMap((c) => c.orders)).toHaveLength(all.length)
  })

  it('keeps every assigned order visible when the resource list is empty (load error)', () => {
    const columns = buildWorkshopBoardColumns('mechanic', [], [order], 'U', 'R')
    expect(columns.map((c) => c.id)).toEqual([
      WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID,
      WORKSHOP_BOARD_REASSIGN_COLUMN_ID,
    ])
    expect(columns[1].orders).toHaveLength(1)
  })

  it('omits the reassign column when all resources are known', () => {
    const columns = buildWorkshopBoardColumns('mechanic', [{ id: 'm1', name: 'A' }], [order], 'U', 'R')
    expect(columns.some((c) => c.id === WORKSHOP_BOARD_REASSIGN_COLUMN_ID)).toBe(false)
  })
})

describe('board presence columns (AUT-1868)', () => {
  const mechanics = [
    { id: 'm1', name: 'Alex', presenceStatus: 'PRESENT' as const, presentSince: '2026-12-10T06:02:00.000Z', leaveUntil: null },
    { id: 'm2', name: 'Bea', presenceStatus: 'ON_LEAVE' as const, presentSince: null, leaveUntil: '2026-12-12' },
    { id: 'm3', name: 'Cem', presenceStatus: 'UNKNOWN' as const, presentSince: null, leaveUntil: null },
  ]

  it('shows a status line per mechanic, none for UNKNOWN (no attendance right or another day)', () => {
    const columns = buildWorkshopBoardColumns('mechanic', mechanics, [], 'u', 'r')
    expect(columns.find((column) => column.id === 'm1')?.presence?.presenceStatus).toBe('PRESENT')
    expect(columns.find((column) => column.id === 'm2')?.presence?.presenceStatus).toBe('ON_LEAVE')
    expect(columns.find((column) => column.id === 'm3')?.presence).toBeUndefined()
  })
})

describe('status columns', () => {
  const o = (id: string, patch: Partial<BoardOrder>): BoardOrder => ({ ...order, id, ...patch })
  const labelOf = (id: string) => id

  it('maps statuses to the five lanes and counts every order once', () => {
    const orders = [
      o('a', { status: 'SCHEDULED' }),
      o('b', { status: 'INTAKE' }),
      o('c', { status: 'IN_PROGRESS' }),
      o('d', { status: 'COMPLETED' }),
    ]
    const cols = buildWorkshopBoardStatusColumns(orders, labelOf)
    expect(cols.map((c) => [c.id, c.orders.map((x) => x.id)])).toEqual([
      ['scheduled', ['a']],
      ['intake', ['b']],
      ['inProgress', ['c']],
      ['waiting', []],
      ['done', ['d']],
    ])
  })

  it('puts parts shortage and paused-for-customer work under waiting, but not unpicked parts', () => {
    const orders = [
      o('s', { status: 'IN_PROGRESS', partsStatus: 'SHORTAGE' }),
      o('w', { status: 'INTAKE', partsStatus: 'WAITING' }),
      o('c', {
        status: 'IN_PROGRESS',
        tasks: [{ id: 't', title: 'x', status: 'WAITING_CUSTOMER', mechanicId: null, lineItems: [] }],
      }),
      o('ready', { status: 'IN_PROGRESS', partsStatus: 'READY' }),
      o('done', { status: 'COMPLETED', partsStatus: 'WAITING' }),
    ]
    const cols = buildWorkshopBoardStatusColumns(orders, labelOf)
    expect(cols.find((c) => c.id === 'waiting')?.orders.map((x) => x.id).sort()).toEqual(['c', 's'])
    expect(cols.find((c) => c.id === 'intake')?.orders.map((x) => x.id)).toEqual(['w'])
    expect(cols.find((c) => c.id === 'inProgress')?.orders.map((x) => x.id)).toEqual(['ready'])
    expect(cols.find((c) => c.id === 'done')?.orders.map((x) => x.id)).toEqual(['done'])
  })
})

describe('waiting on parts', () => {
  type Task = BoardOrder['tasks'][number]
  const task = (patch: Partial<Task>): Task => ({ id: 't', title: 'x', status: 'PAUSED', mechanicId: null, lineItems: [], ...patch })
  const o = (id: string, patch: Partial<BoardOrder>): BoardOrder => ({ ...order, id, status: 'IN_PROGRESS', ...patch })
  const missing = o('missing', { partsStatus: 'SHORTAGE' })
  const notPicked = o('notPicked', { partsStatus: 'WAITING' })
  const paused = o('paused', { partsStatus: 'READY', tasks: [task({ pauseReason: 'WAITING_PARTS' })] })
  const waitingTask = o('waitingTask', { tasks: [task({ status: 'WAITING_PARTS' })] })
  const ready = o('ready', { partsStatus: 'READY' })

  it('covers missing, not picked and paused for parts, but not ready, done tasks or finished orders', () => {
    expect([missing, notPicked, paused, waitingTask].map(isWaitingOnParts)).toEqual([true, true, true, true])
    expect(
      [
        ready,
        o('doneTask', { tasks: [task({ status: 'DONE', pauseReason: 'WAITING_PARTS' })] }),
        o('customer', { tasks: [task({ status: 'WAITING_CUSTOMER', pauseReason: 'WAITING_CUSTOMER' })] }),
        o('finished', { status: 'COMPLETED', partsStatus: 'SHORTAGE' }),
      ].map(isWaitingOnParts),
    ).toEqual([false, false, false, false])
  })

  it('puts missing and paused parts into the waiting lane, but not unpicked ones', () => {
    const orders = [missing, paused, notPicked, ready]
    const lane = buildWorkshopBoardStatusColumns(orders, (id) => id).find((c) => c.id === 'waiting')
    // The paused task makes its order interrupted work, which leads on a tie (AUT-3740).
    expect(lane?.orders.map((x) => x.id)).toEqual(['paused', 'missing'])
  })

  it('lists missing parts first only while the parts filter is on', () => {
    const columns = [{ id: 'c', label: 'c', orders: [notPicked, paused, missing] }]
    const ids = (on: boolean) => sortColumnsByPartsWait(columns, on)[0].orders.map((x) => x.id)
    expect(ids(true)).toEqual(['missing', 'paused', 'notPicked'])
    expect(ids(false)).toEqual(['notPicked', 'paused', 'missing'])
  })
})

describe('waiting rule (AUT-3746)', () => {
  const o = (patch: Partial<BoardOrder>): BoardOrder => ({ ...order, ...patch })
  const task = (patch: Partial<BoardOrder['tasks'][number]>): BoardOrder['tasks'][number] => ({
    id: 't',
    title: 'x',
    status: 'NOT_STARTED',
    mechanicId: null,
    lineItems: [],
    ...patch,
  })
  const laneOf = (value: BoardOrder) =>
    buildWorkshopBoardStatusColumns([value], (id) => id).find((column) => column.orders.length === 1)?.id

  it.each([
    ['PENDING', 'waiting'],
    ['DRAFT', 'intake'],
    ['APPROVED', 'intake'],
    ['DECLINED', 'intake'],
    ['EXPIRED', 'intake'],
    ['DEVIATES', 'intake'],
    [null, 'intake'],
  ] as const)('puts an order with estimate state %s into %s', (estimateState, lane) => {
    expect(isWaitingOrder(o({ estimateState }))).toBe(lane === 'waiting')
    expect(laneOf(o({ estimateState }))).toBe(lane)
  })

  it('keeps a planned appointment in Scheduled whatever is open', () => {
    const planned = o({
      status: 'SCHEDULED',
      estimateState: 'PENDING',
      partsStatus: 'SHORTAGE',
      tasks: [task({ status: 'WAITING_PARTS' })],
    })
    expect(waitingReasonsOf(planned)).toEqual([])
    expect(laneOf(planned)).toBe('scheduled')
  })

  it('never lists a finished order as waiting', () => {
    expect(isWaitingOrder(o({ status: 'COMPLETED', estimateState: 'PENDING' }))).toBe(false)
    expect(isWaitingOrder(o({ status: 'INVOICED', partsStatus: 'SHORTAGE' }))).toBe(false)
  })

  it('leaves it to the server which parts are missing (AUT-4742)', () => {
    const leftOnDoneTask = o({
      partsStatus: 'WAITING',
      tasks: [
        task({
          status: 'DONE',
          lineItems: [
            { id: 'l', type: 'PART', itemNo: 'X', description: 'Teil', quantity: 1, unitPrice: 0, partExecutionStatus: 'REQUESTED' },
          ],
        }),
      ],
    })
    expect(waitingReasonsOf(leftOnDoneTask)).toEqual([])
    expect(waitingReasonsOf(o({ partsStatus: 'SHORTAGE' }))).toEqual(['partsMissing'])
  })

  it('names every reason of a waiting order', () => {
    const stuck = o({
      estimateState: 'PENDING',
      partsStatus: 'SHORTAGE',
      tasks: [task({ status: 'WAITING_PARTS' }), task({ id: 't2', status: 'WAITING_CUSTOMER' })],
    })
    expect(waitingReasonsOf(stuck)).toEqual(['estimatePending', 'partsMissing', 'pausedParts', 'pausedCustomer'])
  })
})
