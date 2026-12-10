import { describe, expect, it } from 'vitest'
import { buildQuickAssignTargets, buildWorkshopBoardColumns, withoutBoardPresence } from './workshop-board-model'
import {
  WORKSHOP_BOARD_REASSIGN_COLUMN_ID,
  WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID,
} from './workshop-board-announcements'
import type { BoardOrder, WorkshopResourcesResponse } from '@/api/workshop'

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
    expect(columns[0].orders).toHaveLength(1)
    expect(columns[1].id).toBe(WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID)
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
    expect(columns[0].orders.map((o) => o.id)).toEqual(['early', 'late', 'none'])
    expect(columns[1].orders.map((o) => o.id)).toEqual(['u-early', 'u-none'])
  })

  it('puts orders on an unknown or inactive resource into a reassign column, in both views', () => {
    const orphan: BoardOrder = { ...order, id: 'o3', mechanicId: 'gone', bayId: 'gone-bay' }
    const all = [order, { ...order, id: 'o2', mechanicId: null }, orphan]

    const mech = buildWorkshopBoardColumns('mechanic', [{ id: 'm1', name: 'Alex' }], all, 'U', 'R')
    expect(mech[0]).toMatchObject({ id: WORKSHOP_BOARD_REASSIGN_COLUMN_ID, label: 'R' })
    expect(mech[0].orders.map((o) => o.id)).toEqual(['o3'])
    expect(mech.flatMap((c) => c.orders)).toHaveLength(all.length)

    const bay = buildWorkshopBoardColumns('bay', [{ id: 'b1', name: 'B1' }], all, 'U', 'R')
    expect(bay[0].id).toBe(WORKSHOP_BOARD_REASSIGN_COLUMN_ID)
    expect(bay[0].orders.map((o) => o.id)).toEqual(['o3'])
    expect(bay.flatMap((c) => c.orders)).toHaveLength(all.length)
  })

  it('keeps every assigned order visible when the resource list is empty (load error)', () => {
    const columns = buildWorkshopBoardColumns('mechanic', [], [order], 'U', 'R')
    expect(columns.map((c) => c.id)).toEqual([
      WORKSHOP_BOARD_REASSIGN_COLUMN_ID,
      WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID,
    ])
    expect(columns[0].orders).toHaveLength(1)
  })

  it('omits the reassign column when all resources are known', () => {
    const columns = buildWorkshopBoardColumns('mechanic', [{ id: 'm1', name: 'A' }], [order], 'U', 'R')
    expect(columns.some((c) => c.id === WORKSHOP_BOARD_REASSIGN_COLUMN_ID)).toBe(false)
  })
})

describe('board presence on other days (AUT-1868)', () => {
  const resources = {
    mechanics: [
      { id: 'm1', name: 'Alex', isActive: true, sortOrder: 1, role: 'MECHANIC', presenceStatus: 'PRESENT', presentSince: '2026-12-10T06:02:00.000Z', leaveUntil: null },
      { id: 'm2', name: 'Bea', isActive: true, sortOrder: 2, role: 'MECHANIC', presenceStatus: 'ON_LEAVE', presentSince: null, leaveUntil: '2026-12-12' },
    ],
    bays: [],
  } as WorkshopResourcesResponse

  it('shows a status line per mechanic for today', () => {
    const columns = buildWorkshopBoardColumns('mechanic', resources.mechanics, [], 'u', 'r')
    expect(columns[0].presence?.presenceStatus).toBe('PRESENT')
    expect(columns[1].presence?.presenceStatus).toBe('ON_LEAVE')
  })

  it('shows no status line and no absence hint once the presence is dropped for another day', () => {
    const stripped = withoutBoardPresence(resources)
    const columns = buildWorkshopBoardColumns('mechanic', stripped?.mechanics ?? [], [], 'u', 'r')
    expect(columns.every((column) => column.presence === undefined)).toBe(true)
    expect(stripped?.mechanics.map((mechanic) => mechanic.presenceStatus)).toEqual(['UNKNOWN', 'UNKNOWN'])
  })

  it('keeps an undefined response undefined', () => {
    expect(withoutBoardPresence(undefined)).toBeUndefined()
  })
})
