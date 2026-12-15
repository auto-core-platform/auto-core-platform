import { describe, expect, it } from 'vitest'
import { groupSlotsByDay, slotWindow } from './slot-helpers'

const NOW = new Date('2026-12-07T10:00:00.000Z')

describe('slotWindow', () => {
  it('starts after the lead time and spans seven days', () => {
    const window = slotWindow(NOW, 24, 42, 0)
    expect(window.from).toBe('2026-12-08T10:00:00.000Z')
    expect(window.to).toBe('2026-12-15T10:00:00.000Z')
    expect(window.hasPrevious).toBe(false)
    expect(window.hasNext).toBe(true)
  })

  it('moves by pages and stops at the horizon', () => {
    const second = slotWindow(NOW, 24, 10, 1)
    expect(second.from).toBe('2026-12-15T10:00:00.000Z')
    expect(second.to).toBe('2026-12-17T10:00:00.000Z')
    expect(second.hasPrevious).toBe(true)
    expect(second.hasNext).toBe(false)
  })
})

describe('groupSlotsByDay', () => {
  it('groups by the day in the site time zone, not in UTC', () => {
    const days = groupSlotsByDay(
      [
        {
          startAt: '2026-12-14T08:00:00.000Z',
          endAt: '2026-12-14T09:00:00.000Z',
        },
        {
          startAt: '2026-12-14T23:30:00.000Z',
          endAt: '2026-12-15T00:30:00.000Z',
        },
        {
          startAt: '2026-12-15T08:00:00.000Z',
          endAt: '2026-12-15T09:00:00.000Z',
        },
      ],
      'Europe/Vienna',
    )
    expect(days.map((day) => day.key)).toEqual(['2026-12-14', '2026-12-15'])
    expect(days[0].slots.map((slot) => slot.label)).toEqual(['09:00'])
    expect(days[1].slots.map((slot) => slot.label)).toEqual(['00:30', '09:00'])
  })

  it('labels the day chip with weekday and date and splits times into morning and afternoon', () => {
    const [day] = groupSlotsByDay(
      [
        { startAt: '2026-12-16T10:30:00.000Z', endAt: '2026-12-16T11:00:00.000Z' },
        { startAt: '2026-12-16T11:00:00.000Z', endAt: '2026-12-16T11:30:00.000Z' },
      ],
      'Europe/Vienna',
    )
    expect(day.weekday).toMatch(/^Mi/)
    expect(day.date).toBe('16.12.')
    expect(day.slots.map((slot) => [slot.label, slot.period])).toEqual([
      ['11:30', 'morning'],
      ['12:00', 'afternoon'],
    ])
  })
})
