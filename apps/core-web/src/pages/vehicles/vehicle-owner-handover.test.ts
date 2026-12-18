import { describe, expect, it } from 'vitest'
import { handOverDayErrorKey, todayIsoDay, validateHandOverDay } from './vehicle-owner-handover'

describe('validateHandOverDay', () => {
  it.each([
    ['', '2026-12-09', null, 'dateRequired'],
    ['2026-12-10', '2026-12-09', null, 'dateInFuture'],
    ['2026-12-09', '2026-12-09', null, null],
    ['2026-11-15', '2026-12-09', '2020-05-01', null],
    ['2020-05-01', '2026-12-09', '2020-05-01', 'dateBeforeOwnerStart'],
    ['2019-01-01', '2026-12-09', '2020-05-01', 'dateBeforeOwnerStart'],
    ['2026-12-09', '2026-12-09', '2026-12-09', null],
    ['2026-12-08', '2026-12-09', '2026-12-09', 'dateBeforeOwnerStart'],
    ['2026-12-10', '2026-12-09', '2026-12-09', 'dateInFuture'],
  ])('day %j today %j owner start %j -> %j', (day, today, ownerStart, expected) => {
    expect(validateHandOverDay(day, today, ownerStart)).toBe(expected)
  })
})

describe('handOverDayErrorKey', () => {
  it('maps the API day rejections and ignores other errors', () => {
    expect(handOverDayErrorKey({ status: 422, data: { code: 'VEHICLE_PARTY_FUTURE_START_UNSUPPORTED' } })).toBe('dateInFuture')
    expect(handOverDayErrorKey({ status: 422, data: { code: 'VEHICLE_PARTY_INTERVAL_INVALID' } })).toBe('dateBeforeOwnerStart')
    expect(handOverDayErrorKey(new Error('boom'))).toBeNull()
  })
})

describe('todayIsoDay', () => {
  it('formats the local calendar day with zero padding', () => {
    expect(todayIsoDay(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
  })
})
