import { describe, expect, it } from 'vitest'

import type { WorkshopResourcesResponse } from '@/api/workshop'
import { buildContextMechanicOptions, rankBySlot } from './planner-mechanic-options'
import { plannerBooking } from '@/test/planner-booking.fixture'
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

  it('AUT-4124: ranks free before booked before absent and ignores the order itself', () => {
    const option = (id: string, away = false) => ({ id, name: id, away, orderCount: 0, remainingMinutes: null })
    const card = plannerBooking('0010', '08:00', '09:00', { mechanicId: 'free' })
    const other = plannerBooking('0011', '08:30', '10:00', { mechanicId: 'booked' })

    const ranked = rankBySlot([option('away', true), option('booked'), option('free')], [card, other], card)

    expect(ranked.map((row) => [row.id, row.busy?.orderNumber ?? null])).toEqual([
      ['free', null],
      ['booked', other.orderNumber],
      ['away', null],
    ])
  })

  it('AUT-3066: is empty without resources', () => {
    expect(buildContextMechanicOptions(undefined, context, '2030-01-07', slot)).toEqual([])
  })
})
