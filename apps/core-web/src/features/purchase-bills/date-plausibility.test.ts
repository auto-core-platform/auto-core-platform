import { describe, expect, it } from 'vitest'
import { invoiceDateIssue, isDueFarAfterInvoiceDate } from './date-plausibility'

/** AUT-3267: today is passed in, so these dates are never compared with the clock. */
describe('invoiceDateIssue', () => {
  it.each([
    ['2030-06-15', null],
    ['2030-01-01', null],
    ['2030-06-16', 'future'],
    ['2031-06-15', 'future'],
    ['2029-12-31', 'previousYear'],
    ['2029-06-15', 'previousYear'],
    ['2029-06-14', 'olderThan12Months'],
    ['2025-06-15', 'olderThan12Months'],
    ['2025-06-14', 'outOfRange'],
    ['2031-06-16', 'outOfRange'],
    ['0026-12-01', 'outOfRange'],
  ])('%s on 2030-06-15 is %s', (day, issue) => {
    expect(invoiceDateIssue(day, '2030-06-15')).toBe(issue)
  })

  it('says nothing for an empty date', () => {
    expect(invoiceDateIssue('', '2030-06-15')).toBeNull()
  })
})

describe('isDueFarAfterInvoiceDate', () => {
  it('flags only a due date more than 2 years after the bill date', () => {
    expect(isDueFarAfterInvoiceDate('2030-06-15', '2032-06-15')).toBe(false)
    expect(isDueFarAfterInvoiceDate('2030-06-15', '2032-06-16')).toBe(true)
    expect(isDueFarAfterInvoiceDate('2030-06-15', '')).toBe(false)
  })
})
