import { describe, expect, it } from 'vitest'
import {
  assessLoanerPeriod,
  defaultLoanerPeriod,
  loanerPeriodFromOrder,
  quickLoanerPeriod,
  toLocalDateTimeInput,
} from './loaner-datetime'

// Local-time constructors keep these tests independent of the runner's time zone.
const at = (day: number, hour: number, minute = 0) => new Date(2030, 5, day, hour, minute)
const local = (date: Date) => toLocalDateTimeInput(date.toISOString())

describe('defaultLoanerPeriod', () => {
  it('rounds the start up to the next quarter hour and ends at closing time', () => {
    expect(defaultLoanerPeriod(at(10, 8, 1))).toEqual({ from: local(at(10, 8, 15)), to: local(at(10, 18)) })
  })

  it('ends the next day when closing is less than an hour away', () => {
    expect(defaultLoanerPeriod(at(10, 17, 30))).toEqual({ from: local(at(10, 17, 30)), to: local(at(11, 18)) })
  })
})

describe('loanerPeriodFromOrder', () => {
  it('uses the order appointment rounded to 15 minutes', () => {
    const order = { scheduled_start_at: at(12, 7, 52).toISOString(), scheduled_end_at: at(12, 15, 1).toISOString() }
    expect(loanerPeriodFromOrder(order, at(10, 8))).toEqual({ from: local(at(12, 7, 45)), to: local(at(12, 15, 15)) })
  })

  it('falls back to the default period without order times', () => {
    expect(loanerPeriodFromOrder(undefined, at(10, 8, 1))).toEqual(defaultLoanerPeriod(at(10, 8, 1)))
  })
})

describe('quickLoanerPeriod', () => {
  it('adds one or two days to the start', () => {
    expect(quickLoanerPeriod('twoDays', local(at(10, 9)))).toEqual({ from: local(at(10, 9)), to: local(at(12, 9)) })
  })

  it('needs an order end after the start for "until order"', () => {
    expect(quickLoanerPeriod('untilOrder', local(at(10, 9)))).toBeNull()
    expect(quickLoanerPeriod('untilOrder', local(at(10, 9)), at(11, 14, 5).toISOString())).toEqual({
      from: local(at(10, 9)),
      to: local(at(11, 14, 15)),
    })
  })
})

describe('assessLoanerPeriod', () => {
  const now = at(10, 12)

  it('accepts a normal period', () => {
    expect(assessLoanerPeriod(local(at(10, 12)), local(at(11, 12)), now)).toBeNull()
  })

  it('rejects an end in the past', () => {
    expect(assessLoanerPeriod(local(at(8, 12)), local(at(9, 12)), now)).toBe('endInPast')
  })

  it('flags a start more than an hour in the past', () => {
    expect(assessLoanerPeriod(local(at(10, 10, 30)), local(at(11, 12)), now)).toBe('startInPast')
    expect(assessLoanerPeriod(local(at(10, 11, 30)), local(at(11, 12)), now)).toBeNull()
  })

  it('flags more than 14 days', () => {
    expect(assessLoanerPeriod(local(at(10, 12)), local(at(25, 12, 1)), now)).toBe('tooLong')
    expect(assessLoanerPeriod(local(at(10, 12)), local(at(24, 12)), now)).toBeNull()
  })
})
