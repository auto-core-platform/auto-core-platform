import { describe, expect, it } from 'vitest'
import { intakePickerlMonth } from './pickerl-due-notice'

const today = new Date(2026, 10, 15)

describe('intakePickerlMonth (AUT-3922)', () => {
  it.each([
    ['overdue', '2025-06', 'OVERDUE', '06/2025'],
    ['in the grace period', '2026-09', 'IN_GRACE', '09/2026'],
    ['due this month', '2026-11', 'DUE_SOON', '11/2026'],
    ['due in three months, over the year end', '2027-02', 'OK', '02/2027'],
    ['due in four months', '2027-03', 'OK', null],
    ['unknown', '2025-06', 'UNKNOWN', null],
    ['without a month', null, 'UNKNOWN', null],
  ])('%s', (_case, due_month, status, expected) => {
    expect(intakePickerlMonth({ due_month, status }, today)).toBe(expected)
  })

  it('has nothing to say without due data', () => {
    expect(intakePickerlMonth(undefined, today)).toBeNull()
  })
})
