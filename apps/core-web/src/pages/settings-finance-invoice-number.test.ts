import { describe, expect, it } from 'vitest'

import {
  financeSavePayload,
  invoiceFieldState,
  invoiceNumberJump,
  invoicePrefixIssue,
  previewInvoiceNumber,
} from './settings-finance-invoice-number'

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

describe('invoiceFieldState', () => {
  const base = { prefix: 'RE-{YYYY}-', nextNumber: 11, showErrors: false, hasNextNumberServerError: false }

  it('previews the next number for valid input', () => {
    expect(invoiceFieldState(base)).toMatchObject({ prefixIssue: null, nextNumberInvalid: false })
    expect(invoiceFieldState(base).preview).toMatch(/^RE-\d{4}-0011$/)
  })

  it('names the prefix problem only after a save attempt and drops the preview', () => {
    expect(invoiceFieldState({ ...base, prefix: ' ' })).toMatchObject({ prefixIssue: 'empty', prefixErrorKey: null, preview: null })
    expect(invoiceFieldState({ ...base, prefix: ' ', showErrors: true }).prefixErrorKey).toBe('finance.invoicing.prefixEmpty')
    expect(invoiceFieldState({ ...base, prefix: 'a b', showErrors: true }).prefixErrorKey).toBe('finance.invoicing.prefixInvalid')
  })

  it('drops the preview for a next number below 1 or one the API rejected', () => {
    expect(invoiceFieldState({ ...base, nextNumber: 0 })).toMatchObject({ nextNumberInvalid: true, preview: null })
    expect(invoiceFieldState({ ...base, hasNextNumberServerError: true }).preview).toBeNull()
  })
})

describe('number limits (AUT-3469)', () => {
  const base = { prefix: 'RE-', showErrors: true, hasNextNumberServerError: false }

  it('accepts 999999999 and rejects anything above with its own message', () => {
    expect(invoiceFieldState({ ...base, nextNumber: 999_999_999 }).nextNumberErrorKey).toBeNull()
    expect(invoiceFieldState({ ...base, nextNumber: 1_000_000_000 })).toMatchObject({
      nextNumberInvalid: true,
      nextNumberErrorKey: 'finance.invoicing.nextNumberTooHigh',
      preview: null,
    })
  })

  it('asks for confirmation only when more than 100 numbers are skipped', () => {
    expect(invoiceNumberJump(501, 601)).toBeNull()
    expect(invoiceNumberJump(501, 602)).toEqual({ from: 501, to: 602, skipped: 101 })
    expect(invoiceNumberJump(501, 923)).toMatchObject({ skipped: 422 })
    expect(invoiceNumberJump(900_501, 501)).toBeNull()
  })
})

describe('financeSavePayload', () => {
  const initial = { invoice_prefix: 'RE-{YYYY}-', next_invoice_number: 1, lock_date: '2026-10-31' }
  const form = { ...initial }

  it('sends nothing for an untouched form', () => {
    expect(financeSavePayload(form, initial)).toEqual({})
  })

  it('sends only the lock date when only the lock date changed', () => {
    expect(financeSavePayload({ ...form, lock_date: '2026-12-31' }, initial)).toEqual({ lock_date: '2026-12-31' })
    expect(financeSavePayload({ ...form, lock_date: '' }, initial)).toEqual({})
  })

  it('sends the number series with its prefix when the number changed', () => {
    expect(financeSavePayload({ ...form, next_invoice_number: 50 }, initial)).toEqual({
      invoice_prefix: 'RE-{YYYY}-',
      next_invoice_number: 50,
    })
  })

  it('sends the shown number with a changed prefix, so the API checks that one (AUT-3468)', () => {
    const loaded = { ...initial, next_invoice_number: 79 }
    expect(financeSavePayload({ ...loaded, invoice_prefix: 'RE-2026-' }, loaded)).toEqual({
      invoice_prefix: 'RE-2026-',
      next_invoice_number: 79,
    })
  })
})
