import { describe, expect, it } from 'vitest'
import {
  buildSlotCreateHref,
  formatSlotParts,
  hoursToMinutes,
  buildPlannerCreateHref,
  parseCreatePrefillParams,
} from './free-slots'

const slot = { bayId: 'bay-2', startAt: '2026-12-08T07:00:00.000Z', endAt: '2026-12-08T10:00:00.000Z' }

describe('hoursToMinutes', () => {
  it('accepts dot and comma decimals', () => {
    expect(hoursToMinutes('3')).toBe(180)
    expect(hoursToMinutes('2,5')).toBe(150)
    expect(hoursToMinutes(' 1.5 ')).toBe(90)
  })

  it('rejects empty, non numeric and out of range input', () => {
    expect(hoursToMinutes('')).toBeNull()
    expect(hoursToMinutes('abc')).toBeNull()
    expect(hoursToMinutes('0')).toBeNull()
    expect(hoursToMinutes('13')).toBeNull()
  })
})

describe('formatSlotParts', () => {
  it('formats day and time range in the site timezone', () => {
    const parts = formatSlotParts(slot, 'Europe/Vienna')
    expect(parts.time).toBe('08:00–11:00')
    expect(parts.day).toContain('8')
  })
})

describe('slot create link', () => {
  it('round-trips bay, start and end through the planner URL', () => {
    const href = buildSlotCreateHref(slot, 'Europe/Vienna')
    const url = new URL(href, 'https://app.test')
    expect(url.pathname).toBe('/workshop/planner')
    expect(url.searchParams.get('date')).toBe('2026-12-08')
    expect(url.searchParams.get('action')).toBe('create')
    expect(parseCreatePrefillParams(url.searchParams)).toEqual({
      bayId: 'bay-2',
      scheduledStartAt: slot.startAt,
      scheduledEndAt: slot.endAt,
    })
  })

  it('ignores incomplete or inverted prefill params', () => {
    expect(parseCreatePrefillParams(new URLSearchParams('date=2026-10-15'))).toBeNull()
    expect(parseCreatePrefillParams(new URLSearchParams('bayId=b&start=x&end=y'))).toBeNull()
    expect(
      parseCreatePrefillParams(
        new URLSearchParams(`bayId=b&start=${slot.endAt}&end=${slot.startAt}`),
      ),
    ).toBeNull()
  })
})

describe('bay-only prefill', () => {
  it('asks for a time suggestion on the day of a capacity cell link', () => {
    expect(parseCreatePrefillParams(new URLSearchParams('date=2026-10-15&bayId=b&action=create'))).toEqual({ bayId: 'b', suggestDate: '2026-10-15' })
  })

  it('suggests nothing without a usable day or with half a window', () => {
    for (const query of ['bayId=b', 'bayId=b&date=morgen', `bayId=b&date=2026-10-15&start=${slot.startAt}`]) {
      expect(parseCreatePrefillParams(new URLSearchParams(query))).toEqual({ bayId: 'b' })
    }
  })
})

describe('buildPlannerCreateHref', () => {
  it('builds the create link with vehicle and trimmed reason', () => {
    const href = buildPlannerCreateHref({ vehicleId: 'veh-1', reason: '  Check  ' })
    const url = new URL(href, 'http://x')
    expect(url.searchParams.get('action')).toBe('create')
    expect(url.searchParams.get('vehicleId')).toBe('veh-1')
    expect(url.searchParams.get('reason')).toBe('Check')
  })

  it('omits an empty reason and round-trips through the parser', () => {
    const url = new URL(buildPlannerCreateHref({ vehicleId: 'veh-1', reason: ' ' }), 'http://x')
    expect(url.searchParams.has('reason')).toBe(false)
    expect(parseCreatePrefillParams(url.searchParams)).toEqual({ vehicleId: 'veh-1' })
  })

  it('carries the order to schedule, only together with a vehicle', () => {
    const href = buildPlannerCreateHref({ vehicleId: 'veh-1', orderId: 'order-9' })
    const url = new URL(href, 'http://x')
    expect(parseCreatePrefillParams(url.searchParams)).toEqual({ vehicleId: 'veh-1', orderId: 'order-9' })
    expect(parseCreatePrefillParams(new URLSearchParams('orderId=order-9'))).toBeNull()
  })
})

describe('noticeId prefill', () => {
  it('carries the case into the create sheet, only together with its vehicle', () => {
    const url = new URL(buildPlannerCreateHref({ vehicleId: 'veh-1', noticeId: 'notice-1' }), 'http://x')
    expect(parseCreatePrefillParams(url.searchParams)).toEqual({ vehicleId: 'veh-1', noticeId: 'notice-1' })
    expect(parseCreatePrefillParams(new URLSearchParams('noticeId=notice-1'))).toBeNull()
  })
})
