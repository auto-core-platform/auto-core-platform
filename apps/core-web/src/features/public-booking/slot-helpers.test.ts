import { describe, expect, it } from 'vitest'
import { calendarMonths, calendarWeeks, groupSlotsByDay, mergeSlots, slotRange } from './slot-helpers'

const NOW = new Date('2026-12-07T10:00:00.000Z')

describe('slotRange', () => {
  it('starts after the lead time and loads at most four weeks in 7-day chunks', () => {
    const range = slotRange(NOW, 24, 42)
    expect(range.from).toBe('2026-12-08T10:00:00.000Z')
    expect(range.to).toBe('2027-01-05T10:00:00.000Z')
    expect(range.chunks).toEqual([
      { from: '2026-12-08T10:00:00.000Z', to: '2026-12-15T10:00:00.000Z' },
      { from: '2026-12-15T10:00:00.000Z', to: '2026-12-22T10:00:00.000Z' },
      { from: '2026-12-22T10:00:00.000Z', to: '2026-12-29T10:00:00.000Z' },
      { from: '2026-12-29T10:00:00.000Z', to: '2027-01-05T10:00:00.000Z' },
    ])
  })

  it('stops at the booking horizon', () => {
    const range = slotRange(NOW, 24, 10)
    expect(range.to).toBe('2026-12-17T10:00:00.000Z')
    expect(range.chunks).toEqual([
      { from: '2026-12-08T10:00:00.000Z', to: '2026-12-15T10:00:00.000Z' },
      { from: '2026-12-15T10:00:00.000Z', to: '2026-12-17T10:00:00.000Z' },
    ])
  })

  it('has no chunks when the lead time reaches past the horizon', () => {
    expect(slotRange(NOW, 48, 1).chunks).toEqual([])
  })
})

describe('mergeSlots', () => {
  it('sorts the chunks into one list and keeps each start once', () => {
    const a = { startAt: '2026-12-08T09:00:00.000Z', endAt: '2026-12-08T09:30:00.000Z' }
    const b = { startAt: '2026-12-15T09:00:00.000Z', endAt: '2026-12-15T09:30:00.000Z' }
    expect(mergeSlots([[b], [a, b]])).toEqual([a, b])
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

  it('splits times into morning and afternoon at 12:00 site time', () => {
    const [day] = groupSlotsByDay(
      [
        { startAt: '2026-12-16T10:30:00.000Z', endAt: '2026-12-16T11:00:00.000Z' },
        { startAt: '2026-12-16T11:00:00.000Z', endAt: '2026-12-16T11:30:00.000Z' },
      ],
      'Europe/Vienna',
    )
    expect(day.slots.map((slot) => [slot.label, slot.period])).toEqual([
      ['11:30', 'morning'],
      ['12:00', 'afternoon'],
    ])
  })
})

describe('calendarWeeks', () => {
  it('fills whole Monday-to-Sunday weeks from the first to the last day', () => {
    const weeks = calendarWeeks('2026-12-16', '2027-01-04')
    expect(weeks).toHaveLength(4)
    expect(weeks[0][0]).toBe('2026-12-14')
    expect(weeks[0][6]).toBe('2026-12-20')
    expect(weeks[3][0]).toBe('2027-01-04')
    expect(weeks.every((week) => week.length === 7)).toBe(true)
  })
})

describe('calendarMonths', () => {
  it('names one month, or both months when the window crosses a month boundary', () => {
    expect(calendarMonths('2026-12-01', '2026-12-28', 'en-GB')).toEqual(['December 2026'])
    expect(calendarMonths('2026-12-16', '2027-01-04', 'en-GB')).toEqual(['December 2026', 'January 2027'])
  })
})
