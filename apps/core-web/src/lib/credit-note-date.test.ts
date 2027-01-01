import { describe, expect, it } from 'vitest'
import { defaultCreditNoteDate, isCreditDateLocked, readFiscalLockDay } from './credit-note-date'

describe('defaultCreditNoteDate (AUT-2944)', () => {
  it('WHEN the invoice is older THEN today in the site time zone is used, not the invoice date', () => {
    // 23:30 UTC on 19 Dec is already 20 Dec in Vienna.
    expect(defaultCreditNoteDate('2026-11-21', 'Europe/Vienna', new Date('2026-12-19T23:30:00Z'))).toBe('2026-12-20')
  })

  it('WHEN the invoice date is later than today (edge case) THEN the invoice date stays valid', () => {
    expect(defaultCreditNoteDate('2026-12-21', 'Europe/Vienna', new Date('2026-12-19T10:00:00Z'))).toBe('2026-12-21')
  })
})

describe('readFiscalLockDay / isCreditDateLocked (AUT-2944)', () => {
  const lockedError = { response: { status: 422, data: { code: 'FISCAL_PERIOD_LOCKED', lockDay: '2026-11-30' } } }

  it('WHEN the API reports a locked period THEN the lock day is read and dates up to it are locked', () => {
    const day = readFiscalLockDay(lockedError)
    expect(day).toBe('2026-11-30')
    expect(isCreditDateLocked('2026-11-30', day)).toBe(true)
    expect(isCreditDateLocked('2026-12-01', day)).toBe(false)
  })

  it('WHEN the month is in closing THEN its last day is read, too (AUT-4900)', () => {
    const inClosing = { response: { status: 422, data: { code: 'FISCAL_PERIOD_IN_CLOSING', lockDay: '2026-12-31' } } }
    expect(readFiscalLockDay(inClosing)).toBe('2026-12-31')
  })

  it('WHEN the error is another code or has no lock day THEN null is returned', () => {
    expect(readFiscalLockDay({ response: { status: 422, data: { code: 'OTHER', lockDay: '2026-11-30' } } })).toBeNull()
    expect(readFiscalLockDay({ response: { status: 422, data: { code: 'FISCAL_PERIOD_LOCKED' } } })).toBeNull()
    expect(isCreditDateLocked('2026-11-01', null)).toBe(false)
  })
})
