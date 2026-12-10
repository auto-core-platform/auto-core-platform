import { describe, expect, it } from 'vitest'

import { invoicePrefixIssue, previewInvoiceNumber } from './settings-finance-invoice-number'

describe('invoicePrefixIssue (AUT-1652)', () => {
  it.each([
    ['RE-{YYYY}-', null],
    ['INV/26.', null],
    ['', 'empty'],
    ['   ', 'empty'],
    ['RE 26', 'invalid'],
    ['x'.repeat(21), 'invalid'],
    ['RE-{YY}-', 'invalid'],
  ])('%j -> %s', (prefix, expected) => {
    expect(invoicePrefixIssue(prefix)).toBe(expected)
  })
})

describe('previewInvoiceNumber (AUT-1652)', () => {
  const now = new Date(2026, 11, 9, 10, 0, 0)
  it('replaces {YYYY} and pads to four digits', () => {
    expect(previewInvoiceNumber('RE-{YYYY}-', 11, now)).toBe('RE-2026-0011')
  })
  it('keeps a prefix without placeholder and trims it', () => {
    expect(previewInvoiceNumber(' INV- ', 12345, now)).toBe('INV-12345')
  })
})
