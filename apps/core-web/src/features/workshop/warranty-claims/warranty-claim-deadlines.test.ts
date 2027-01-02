import { describe, expect, it } from 'vitest'
import {
  claimAgeDays,
  isFollowUpOverdue,
  isSubmitByOverdue,
  summarizeOrderClaims,
  type DeadlineClaim,
} from './warranty-claim-deadlines'

const TODAY = '2031-03-10'

function claim(patch: Partial<DeadlineClaim>): DeadlineClaim {
  return { status: 'DRAFT', submitByDate: null, followUpDate: null, createdAt: '2031-01-01T08:00:00.000Z', ...patch }
}

describe('deadlines of a claim (AUT-4231)', () => {
  it('marks a day as overdue only after it has passed', () => {
    expect(isSubmitByOverdue(claim({ submitByDate: '2031-03-09' }), TODAY)).toBe(true)
    expect(isSubmitByOverdue(claim({ submitByDate: TODAY }), TODAY)).toBe(false)
    expect(isFollowUpOverdue(claim({ followUpDate: '2031-03-09' }), TODAY)).toBe(true)
    expect(isFollowUpOverdue(claim({ followUpDate: TODAY }), TODAY)).toBe(false)
  })

  it('drops "submit by" once submitted and both once closed', () => {
    expect(isSubmitByOverdue(claim({ status: 'SUBMITTED_EXTERNALLY', submitByDate: '2031-01-01' }), TODAY)).toBe(false)
    expect(isFollowUpOverdue(claim({ status: 'APPROVED', followUpDate: '2031-01-01' }), TODAY)).toBe(true)
    expect(isFollowUpOverdue(claim({ status: 'CLOSED', followUpDate: '2031-01-01' }), TODAY)).toBe(false)
  })

  it('counts the age on the Vienna calendar', () => {
    // 23:30 UTC is already the next day in Vienna.
    expect(claimAgeDays('2031-03-08T23:30:00.000Z', TODAY)).toBe(1)
    expect(claimAgeDays('2031-03-10T08:00:00.000Z', TODAY)).toBe(0)
  })

  it('names the open claim that is due first, counts the others and flags any overdue one', () => {
    expect(summarizeOrderClaims([], TODAY)).toBeNull()
    expect(summarizeOrderClaims([claim({ status: 'CLOSED' })], TODAY)).toEqual({
      status: 'CLOSED',
      overdue: false,
      more: 0,
    })
    expect(
      summarizeOrderClaims(
        [
          claim({ status: 'DRAFT' }),
          claim({ status: 'SUBMITTED_EXTERNALLY', followUpDate: '2031-03-01' }),
          claim({ status: 'CLOSED' }),
        ],
        TODAY,
      ),
    ).toEqual({ status: 'SUBMITTED_EXTERNALLY', overdue: true, more: 1 })
  })
})
