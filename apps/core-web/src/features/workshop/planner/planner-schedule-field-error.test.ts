import { describe, expect, it } from 'vitest'
import { scheduleFieldErrorMessage } from './planner-schedule-field-error'

describe('scheduleFieldErrorMessage', () => {
  it('returns a message for the date range and duration codes', () => {
    for (const code of ['WORKSHOP_DATE_OUT_OF_RANGE', 'WORKSHOP_DURATION_TOO_LONG']) {
      expect(scheduleFieldErrorMessage({ data: { code, message: code } }, 'fallback')).not.toBeNull()
    }
    expect(scheduleFieldErrorMessage({ data: { code: 'WORKSHOP_DATE_OUT_OF_RANGE', message: 'x' } }, 'fallback')).toMatch(/Zeitraum/)
    expect(scheduleFieldErrorMessage({ data: { code: 'WORKSHOP_DURATION_TOO_LONG', message: 'x' } }, 'fallback')).toMatch(/14 Tage/)
  })

  it('ignores other failures so they stay a toast', () => {
    expect(scheduleFieldErrorMessage({ data: { code: 'BAY_NOT_FOUND', message: 'x' } }, 'fallback')).toBeNull()
    expect(scheduleFieldErrorMessage(new Error('boom'), 'fallback')).toBeNull()
  })
})
