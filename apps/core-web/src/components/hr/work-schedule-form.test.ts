// @vitest-environment node
import { describe, expect, it } from 'vitest'

import deHr from '../../../../../locales/de/hr.json'
import { buildDefaultDays, isEndNotAfterStart, isScheduleFormDirty, validateDays } from './work-schedule-form'

describe('work-schedule-form', () => {
  it('requires exactly seven unique weekdays', () => {
    expect(validateDays(buildDefaultDays())).toBeNull()

    const incomplete = buildDefaultDays().slice(0, 6)
    expect(validateDays(incomplete)).toBe(deHr.workSchedule.validation.mustHaveSevenDays)

    const duplicateWeekday = buildDefaultDays().map((day, index) => ({
      ...day,
      weekday: index === 0 ? 2 : day.weekday,
    }))
    expect(validateDays(duplicateWeekday)).toBe(deHr.workSchedule.validation.eachWeekdayOnce)
  })

  it('rejects working days without times and non-working days with times', () => {
    const missingTimes = buildDefaultDays().map((day) =>
      day.weekday === 1 ? { ...day, startTime: null, endTime: null } : day,
    )
    expect(validateDays(missingTimes)).toBe(
      deHr.workSchedule.validation.requiresTimes.replace('{{day}}', deHr.workSchedule.weekdays['1']),
    )

    const extraTimes = buildDefaultDays().map((day) =>
      day.weekday === 6 ? { ...day, isWorking: false, startTime: '08:00', endTime: '12:00' } : day,
    )
    expect(validateDays(extraTimes)).toBe(
      deHr.workSchedule.validation.noTimesWhenNotWorking.replace('{{day}}', deHr.workSchedule.weekdays['6']),
    )
  })
})

describe('isScheduleFormDirty', () => {
  const saved = buildDefaultDays()
  const base = {
    active: true,
    savedDays: saved,
    savedSiteId: 'site-1',
    correctionDays: buildDefaultDays(),
    siteId: 'site-1',
    versionOpen: false,
    newVersionDays: buildDefaultDays(),
    effectiveFrom: '',
    defaultEffectiveFrom: '',
  }

  it('is clean for an untouched schedule', () => {
    expect(isScheduleFormDirty(base)).toBe(false)
  })

  it('is never dirty while inactive', () => {
    const changed = buildDefaultDays().map((day) => ({ ...day, breakMinutes: 30 }))
    expect(isScheduleFormDirty({ ...base, active: false, correctionDays: changed })).toBe(false)
  })

  it('is dirty after a day or the site changed', () => {
    const changed = buildDefaultDays().map((day) => (day.weekday === 1 ? { ...day, breakMinutes: 30 } : day))
    expect(isScheduleFormDirty({ ...base, correctionDays: changed })).toBe(true)
    expect(isScheduleFormDirty({ ...base, siteId: 'site-2' })).toBe(true)
  })

  it('is dirty when the open new version has an effective date', () => {
    expect(isScheduleFormDirty({ ...base, versionOpen: true, effectiveFrom: '2030-01-01' })).toBe(true)
    expect(isScheduleFormDirty({ ...base, versionOpen: true })).toBe(false)
  })

  it('treats the first version as clean while it still holds the defaults', () => {
    const first = { ...base, savedDays: null, defaultEffectiveFrom: '2024-03-01', effectiveFrom: '2024-03-01' }
    expect(isScheduleFormDirty(first)).toBe(false)
    expect(isScheduleFormDirty({ ...first, effectiveFrom: '2024-04-01' })).toBe(true)
  })
})

describe('isEndNotAfterStart (AUT-2593)', () => {
  const day = { ...buildDefaultDays()[0], isWorking: true }
  it('flags a night window and equal times on a working day only', () => {
    expect(isEndNotAfterStart({ ...day, startTime: '18:00', endTime: '08:00' })).toBe(true)
    expect(isEndNotAfterStart({ ...day, startTime: '08:00', endTime: '08:00' })).toBe(true)
    expect(isEndNotAfterStart({ ...day, startTime: '08:00', endTime: '17:00' })).toBe(false)
    expect(isEndNotAfterStart({ ...day, isWorking: false, startTime: '18:00', endTime: '08:00' })).toBe(false)
  })
})
