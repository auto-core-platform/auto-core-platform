// @vitest-environment node
import { describe, expect, it } from 'vitest'

import {
  averageExpectedMinutesPerWorkday,
  daysToMinutes,
  FALLBACK_AVG_WORKDAY_MINUTES,
  approxLeaveDays,
  displayAverageWorkdayMinutes,
  scheduleAverageWorkdayMinutes,
  workdayMinutesFromTimes,
  projectedLeaveRemaining,
} from './hr-leave-minutes'

const standardWeek: Array<{
  isWorking: boolean
  startTime: string | null
  endTime: string | null
  breakMinutes: number
}> = [
  { isWorking: true, startTime: '07:30', endTime: '17:00', breakMinutes: 0 },
  { isWorking: true, startTime: '07:30', endTime: '17:00', breakMinutes: 0 },
  { isWorking: true, startTime: '07:30', endTime: '17:00', breakMinutes: 0 },
  { isWorking: true, startTime: '07:30', endTime: '17:00', breakMinutes: 0 },
  { isWorking: true, startTime: '07:30', endTime: '17:00', breakMinutes: 0 },
  { isWorking: false, startTime: null, endTime: null, breakMinutes: 0 },
  { isWorking: false, startTime: null, endTime: null, breakMinutes: 0 },
]

describe('hr-leave-minutes', () => {
  it('computes workday minutes from door-to-door times', () => {
    expect(workdayMinutesFromTimes('07:30', '17:00', 0)).toBe(570)
    expect(workdayMinutesFromTimes('08:00', '12:30', 30)).toBe(240)
  })

  it('averages working weekdays and falls back when none are working', () => {
    expect(averageExpectedMinutesPerWorkday(standardWeek)).toBe(570)
    expect(
      averageExpectedMinutesPerWorkday(
        standardWeek.map((day) => ({ ...day, isWorking: false, startTime: null, endTime: null })),
      ),
    ).toBe(FALLBACK_AVG_WORKDAY_MINUTES)
  })

  it('uses the earliest future version when no current schedule exists, 480 conversion basis without any', () => {
    const later = standardWeek.map((day) => ({ ...day, endTime: day.isWorking ? '12:00' : null }))
    const history = [
      { days: later, effectiveFrom: '2027-06-01' },
      { days: standardWeek, effectiveFrom: '2027-01-04' },
    ]
    expect(scheduleAverageWorkdayMinutes({ isSuccess: true, data: { current: null, history } })).toBe(570)
    expect(scheduleAverageWorkdayMinutes({ isSuccess: true, data: { current: null, history: [] } })).toBe(
      FALLBACK_AVG_WORKDAY_MINUTES,
    )
    expect(displayAverageWorkdayMinutes({ isSuccess: true, data: { current: null, history: [] } })).toBe(0)
    expect(displayAverageWorkdayMinutes({ isSuccess: true, data: { current: null, history } })).toBe(570)
  })

  it('AUT-2391: typed-in allowance days of an employee without any schedule still convert with 480, never 0', () => {
    const noSchedule = { isSuccess: true, data: { current: null, history: [] } }
    expect(daysToMinutes(25, scheduleAverageWorkdayMinutes(noSchedule))).toBe(12000)
  })

  it('converts days to minutes using the average workday', () => {
    expect(daysToMinutes(25, 515)).toBe(12875)
  })

  it('converts leave minutes to days with one decimal, or null without a workday length', () => {
    expect(approxLeaveDays(10025, 515)).toBe(19.5)
    expect(approxLeaveDays(12875, 515)).toBe(25)
    expect(approxLeaveDays(12875, 480)).toBe(26.8)
    expect(approxLeaveDays(500, 0)).toBeNull()
  })
})

describe('projectedLeaveRemaining', () => {
  // 1000 allowance + 500 carryover - 1100 booked = 400 remaining
  const base = { annualLeaveMinutes: 1000, entitledLeaveMinutes: 1000, carryoverMinutes: 500, remainingLeaveMinutes: 400 }

  it('returns null while allowance and carryover are unchanged', () => {
    expect(projectedLeaveRemaining(base, 1000, 500)).toBeNull()
    expect(projectedLeaveRemaining(base, null, null)).toBeNull()
  })

  it('goes negative when the allowance drops below the booked minutes', () => {
    expect(projectedLeaveRemaining(base, 500, null)).toBe(-100)
  })

  it('stays positive when the allowance covers the booked minutes', () => {
    expect(projectedLeaveRemaining(base, 700, null)).toBe(100)
  })

  it('counts a carryover reduced in the same save', () => {
    expect(projectedLeaveRemaining(base, 700, 0)).toBe(-400)
    expect(projectedLeaveRemaining(base, null, 0)).toBe(-100)
  })

  it('does not warn when a raised carryover offsets a lowered allowance', () => {
    expect(projectedLeaveRemaining(base, 500, 1500)).toBe(900)
  })

  it('scales a pro-rated entitlement with the new allowance', () => {
    expect(projectedLeaveRemaining({ ...base, entitledLeaveMinutes: 500, remainingLeaveMinutes: 100 }, 400, null)).toBe(-200)
  })
})
