import { describe, expect, it } from 'vitest'
import { accountNumberOwner, blankFieldErrors, revenueGroupFieldErrorsFromApi } from './revenue-group-form'

describe('revenue group form helpers (AUT-2167)', () => {
  it('flags whitespace-only name and account number', () => {
    expect(blankFieldErrors({ name: '   ', account_number: ' ' })).toEqual({
      name: 'REVENUE_GROUP_FIELD_BLANK',
      account_number: 'REVENUE_GROUP_FIELD_BLANK',
    })
    expect(blankFieldErrors({ name: 'A', account_number: '4000' })).toEqual({})
  })

  it('maps the duplicate-name 409 to the name field', () => {
    const error = { status: 409, data: { code: 'REVENUE_GROUP_NAME_TAKEN' } }
    expect(revenueGroupFieldErrorsFromApi(error)).toEqual({ name: 'REVENUE_GROUP_NAME_TAKEN' })
  })

  it('maps 400 field issues and ignores unknown fields and other errors', () => {
    const error = {
      status: 400,
      data: {
        code: 'REVENUE_GROUP_VALIDATION_FAILED',
        field_issues: [
          { field: 'account_number', code: 'REVENUE_GROUP_FIELD_BLANK' },
          { field: 'tax_rate', code: 'X' },
        ],
      },
    }
    expect(revenueGroupFieldErrorsFromApi(error)).toEqual({ account_number: 'REVENUE_GROUP_FIELD_BLANK' })
    expect(revenueGroupFieldErrorsFromApi(new Error('boom'))).toEqual({})
  })

  it('finds the other group using an account number', () => {
    const groups = [{ name: 'Teile', account_number: '4000' }]
    expect(accountNumberOwner(groups, ' 4000 ')).toBe('Teile')
    expect(accountNumberOwner(groups, '4100')).toBeNull()
    expect(accountNumberOwner(groups, '  ')).toBeNull()
    expect(accountNumberOwner(undefined, '4000')).toBeNull()
  })
})
