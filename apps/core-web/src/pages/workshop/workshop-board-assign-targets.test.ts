import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import enWorkshop from '../../../../../locales/en/workshop.json'
import { i18n } from '@/lib/i18n'
import type { BoardAssignmentTarget, BoardOrder, WorkshopResourcesResponse } from '@/api/workshop'
import { withMechanicAvailability } from './workshop-board-assign-targets'

const t = i18n.getFixedT('de', 'workshop')

const mechanic = (id: string, presence: Record<string, unknown>) =>
  ({ id, name: id, presentSince: null, leaveUntil: null, targetHoursOnDay: 8, ...presence }) as unknown as
    WorkshopResourcesResponse['mechanics'][number]

const target = (id: string): BoardAssignmentTarget => ({ kind: 'mechanic', id, label: id })
const bay: BoardAssignmentTarget = { kind: 'bay', id: 'bay-1', label: 'Bay' }

const mechanics = [
  mechanic('leave', { presenceStatus: 'ON_LEAVE', leaveUntil: '2026-12-23' }),
  mechanic('late', { presenceStatus: 'NOT_PRESENT' }),
  mechanic('busy', { presenceStatus: 'PRESENT' }),
  mechanic('noplan', { presenceStatus: 'UNKNOWN', targetHoursOnDay: null }),
]
const orders = [
  { id: 'o1', mechanicId: 'busy', plannedLaborHoursOnDay: 2.5 },
  { id: 'o2', mechanicId: 'late', plannedLaborHoursOnDay: 12 },
] as unknown as BoardOrder[]

describe('withMechanicAvailability (AUT-3752)', () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-10T08:00:00.000Z'))
    i18n.addResourceBundle('en', 'workshop', enWorkshop, true, true)
  })
  afterAll(() => {
    vi.useRealTimers()
  })

  const targets = [...mechanics.map((m) => target(m.id)), bay]

  it('lists present mechanics first and shows absence and free hours per person', () => {
    const result = withMechanicAvailability(t, targets, mechanics, orders)
    expect(result.map(({ id, detail }) => [id, detail])).toEqual([
      ['busy', '5,5 h frei'],
      ['noplan', undefined],
      ['bay-1', undefined],
      ['leave', 'Abwesend bis 23.12.'],
      ['late', 'noch nicht da · 0 h frei'],
    ])
    expect(result.map((entry) => entry.label)).toEqual(['busy', 'noplan', 'Bay', 'leave', 'late'])
  })

  it('writes the detail in English', () => {
    const result = withMechanicAvailability(i18n.getFixedT('en', 'workshop'), targets, mechanics, orders)
    expect(result.map((entry) => entry.detail)).toContain('Absent until 23.12.')
    expect(result[0].detail).toMatch(/h free$/)
  })

  it('leaves an empty list empty', () => {
    expect(withMechanicAvailability(t, [], [], [])).toEqual([])
  })
})
