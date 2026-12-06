import { describe, expect, it } from 'vitest'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import {
  canEditWorkshopOrderTimes,
  extendEndByMinutes,
  scheduleFromLocalTimes,
  shiftScheduleToLocalDate,
} from './workshop-schedule-date'

describe('shiftScheduleToLocalDate', () => {
  it('keeps the Vienna wall-clock start and the duration on the chosen day', () => {
    const shifted = shiftScheduleToLocalDate(
      '2026-08-21T06:00:00.000Z',
      '2026-08-21T07:30:00.000Z',
      '2026-08-24',
      DEFAULT_TIME_ZONE,
    )

    expect(shifted).toEqual({
      scheduledStartAt: '2026-08-24T06:00:00.000Z',
      scheduledEndAt: '2026-08-24T07:30:00.000Z',
    })
  })
})

describe('AUT-2073 time helpers', () => {
  it('applies local start and end times on the day of the start', () => {
    expect(
      scheduleFromLocalTimes('2026-08-21T06:00:00.000Z', '09:00', '13:30', DEFAULT_TIME_ZONE),
    ).toEqual({
      scheduledStartAt: '2026-08-21T07:00:00.000Z',
      scheduledEndAt: '2026-08-21T11:30:00.000Z',
    })
  })

  it('rejects an end that is not after the start', () => {
    expect(scheduleFromLocalTimes('2026-08-21T06:00:00.000Z', '09:00', '09:00', DEFAULT_TIME_ZONE)).toBeNull()
  })

  it('extends the end by minutes', () => {
    expect(extendEndByMinutes('2026-08-21T07:30:00.000Z', 60)).toBe('2026-08-21T08:30:00.000Z')
  })

  it.each([
    ['SCHEDULED', true],
    ['IN_PROGRESS', true],
    ['COMPLETED', false],
  ])('%s order times editable: %s', (status, expected) => {
    expect(
      canEditWorkshopOrderTimes({
        status,
        bayId: 'bay-1',
        scheduledStartAt: '2026-08-21T06:00:00.000Z',
        scheduledEndAt: '2026-08-21T07:00:00.000Z',
      }),
    ).toBe(expected)
  })
})
