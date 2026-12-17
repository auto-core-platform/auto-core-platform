import { describe, expect, it } from 'vitest'
import { loanerLimitIssues } from './loaner-limit-issues'

function apiError(field_issues: { field: string; code: string }[]) {
  return { response: { status: 400, data: { statusCode: 400, code: 'X', field_issues } } }
}

describe('loanerLimitIssues', () => {
  it('maps the coded field issues of each limit', () => {
    expect(
      loanerLimitIssues(
        apiError([
          { field: 'dailyRateCents', code: 'LOANER_DAILY_RATE_TOO_LARGE' },
          { field: 'feeCents', code: 'LOANER_FEE_TOO_LARGE' },
          { field: 'odometerIn', code: 'LOANER_ODOMETER_TOO_LARGE' },
        ]),
      ),
    ).toEqual({
      dailyRateCents: 'LOANER_DAILY_RATE_TOO_LARGE',
      feeCents: 'LOANER_FEE_TOO_LARGE',
      odometerIn: 'LOANER_ODOMETER_TOO_LARGE',
    })
  })

  it('ignores other errors', () => {
    expect(loanerLimitIssues(apiError([{ field: 'feeCents', code: 'SOMETHING_ELSE' }]))).toEqual({})
    expect(loanerLimitIssues(new Error('boom'))).toEqual({})
  })
})
