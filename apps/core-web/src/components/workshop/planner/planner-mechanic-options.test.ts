import { describe, expect, it } from 'vitest'

import type { WorkshopResourcesResponse } from '@/api/workshop'
import { buildContextMechanicOptions } from './planner-mechanic-options'
import type { PlannerMechanicContextValue } from './planner-mechanic-context'

const context = {
  bookings: [],
  employeesAway: [],
  openings: [],
  holidays: [],
  timezone: 'Europe/Vienna',
} as unknown as PlannerMechanicContextValue

const slot = { startAt: '2030-01-07T08:00:00.000Z', endAt: '2030-01-07T09:00:00.000Z' }

describe('planner mechanic options', () => {
  it('AUT-3066: offers every active resource the API returns, also an apprentice', () => {
    const resources = {
      bays: [],
      mechanics: [
        { id: 'a', name: 'Lena', role: 'APPRENTICE', isActive: true, sortOrder: 0 },
        { id: 'b', name: 'Max', role: 'MECHANIC', isActive: false, sortOrder: 1 },
      ],
    } as unknown as WorkshopResourcesResponse

    const options = buildContextMechanicOptions(resources, context, '2030-01-07', slot)

    expect(options.map((option) => option.id)).toEqual(['a'])
  })

  it('AUT-3066: is empty without resources', () => {
    expect(buildContextMechanicOptions(undefined, context, '2030-01-07', slot)).toEqual([])
  })
})
