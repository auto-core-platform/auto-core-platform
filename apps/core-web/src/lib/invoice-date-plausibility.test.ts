import { describe, expect, it } from 'vitest'

import { supplyDatePayload } from '@/pages/sales/invoice-draft-supply-dates'
import { dueDatePayload } from './invoice-due-date'
import { hasDateOutOfRange, invoiceDateNote, unusualInvoiceDates } from './invoice-date-plausibility'

const TODAY = '2026-12-27'
const day = (year: number, month: number, date: number) => new Date(year, month - 1, date)

describe('invoice date plausibility (AUT-3328)', () => {
  it('refuses impossible years and accepts the limits', () => {
    expect(invoiceDateNote('dueDate', day(2126, 12, 1), TODAY)).toBe('outOfRange')
    expect(invoiceDateNote('supplyDate', day(2028, 1, 1), TODAY)).toBe('outOfRange')
    expect(invoiceDateNote('supplyDate', day(2021, 12, 26), TODAY)).toBe('outOfRange')
    expect(invoiceDateNote('supplyDate', day(2021, 12, 27), TODAY)).toBe('supplyOld')
    expect(invoiceDateNote('dueDate', day(2027, 12, 27), TODAY)).toBe('dueFar')
  })

  it('names unusual supply and due dates only', () => {
    expect(invoiceDateNote('dueDate', day(2027, 6, 25), TODAY)).toBeNull()
    expect(invoiceDateNote('dueDate', day(2027, 6, 26), TODAY)).toBe('dueFar')
    expect(invoiceDateNote('supplyDate', day(2025, 12, 27), TODAY)).toBeNull()
    expect(invoiceDateNote('supplyDate', day(2025, 12, 26), TODAY)).toBe('supplyOld')
    expect(invoiceDateNote('supplyDateTo', day(2026, 12, 28), TODAY)).toBe('supplyFuture')
    expect(invoiceDateNote('supplyDate', null, TODAY)).toBeNull()
    expect(
      unusualInvoiceDates({ dueDate: day(2126, 1, 1), supplyDate: day(2026, 12, 28), supplyDateTo: null }, TODAY),
    ).toEqual([{ field: 'supplyDate', date: day(2026, 12, 28), note: 'supplyFuture' }])
  })

  it('blocks issuing and never sends an impossible date', () => {
    const impossible = day(2126, 12, 1)
    expect(hasDateOutOfRange({ dueDate: impossible, supplyDate: null, supplyDateTo: null })).toBe(true)
    expect(dueDatePayload(true, impossible)).toEqual({})
    expect(supplyDatePayload(impossible, null)).toEqual({})
  })
})
