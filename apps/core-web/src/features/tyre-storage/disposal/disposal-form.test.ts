import { describe, expect, it } from 'vitest'
import { buildDisposeBody, disposeBlockedReason, DOCUMENT_MAX_BYTES, type DisposeForm } from './disposal-form'

const TODAY = '2026-03-10'
const EMPTY: DisposeForm = { reason: '', consentType: '', consentDate: '', file: null, personName: '', consentTime: '', staffName: '' }
const file = new File(['%PDF'], 'zustimmung.pdf', { type: 'application/pdf' })
const WRITTEN: DisposeForm = { ...EMPTY, reason: 'abgefahren', consentType: 'WRITTEN', consentDate: TODAY, file }
const VERBAL: DisposeForm = {
  ...EMPTY, reason: ' abgefahren ', consentType: 'VERBAL', consentDate: TODAY,
  personName: ' Max Muster ', consentTime: '14:30', staffName: ' Sara ',
}

describe('disposeBlockedReason', () => {
  it.each([
    [EMPTY, 'reason'],
    [{ ...EMPTY, reason: '   ' }, 'reason'],
    [{ ...EMPTY, reason: 'x' }, 'type'],
    [{ ...WRITTEN, consentDate: '' }, 'date'],
    [{ ...WRITTEN, consentDate: '2026-03-11' }, 'dateFuture'],
    [{ ...WRITTEN, file: null }, 'document'],
    [{ ...VERBAL, personName: ' ' }, 'person'],
    [{ ...VERBAL, consentTime: '25:00' }, 'time'],
    [{ ...VERBAL, staffName: '' }, 'staff'],
    [WRITTEN, null],
    [VERBAL, null],
  ] as const)('names the first missing field (%#)', (form, expected) => {
    expect(disposeBlockedReason(form, TODAY)).toBe(expected)
  })

  it('refuses a document above the API limit', () => {
    const big = new File(['x'], 'big.pdf')
    Object.defineProperty(big, 'size', { value: DOCUMENT_MAX_BYTES + 1 })
    expect(disposeBlockedReason({ ...WRITTEN, file: big }, TODAY)).toBe('documentTooLarge')
  })
})

describe('buildDisposeBody', () => {
  it('sends the document for written consent only', () => {
    expect(buildDisposeBody({ ...WRITTEN, consentType: 'WRITTEN' }, 'doc-1')).toEqual({
      reason: 'abgefahren', consentType: 'WRITTEN', consentDate: TODAY, documentId: 'doc-1',
    })
  })

  it('sends person, time and staff for verbal consent', () => {
    expect(buildDisposeBody({ ...VERBAL, consentType: 'VERBAL' })).toEqual({
      reason: 'abgefahren', consentType: 'VERBAL', consentDate: TODAY,
      personName: 'Max Muster', consentTime: '14:30', staffName: 'Sara',
    })
  })
})
