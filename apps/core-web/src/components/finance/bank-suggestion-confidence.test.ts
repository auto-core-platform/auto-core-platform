import { describe, expect, it } from 'vitest'
import type { BankSuggestion } from '@/api/useBankReconciliation'
import {
  assessBankSuggestion,
  canConfirmWithEnter,
  findOtherInvoiceNumber,
} from './bank-suggestion-confidence'

function suggestion(invoiceNumber: string, codes: string[]): BankSuggestion {
  return {
    invoiceId: invoiceNumber,
    invoiceNumber,
    outstandingAmount: '10.00',
    suggestedAmount: '10.00',
    remainingInvoiceAmount: '0.00',
    unallocatedTransferAmount: '0.00',
    score: 1,
    reasons: codes.map((code) => ({ code, value: 'x' })) as BankSuggestion['reasons'],
  }
}

describe('assessBankSuggestion', () => {
  it('rates invoice number in reference without conflict as SURE', () => {
    const result = assessBankSuggestion(suggestion('RE-2026-0042', ['INVOICE_NO_IN_REFERENCE']), 'Rechnung RE-2026-0042')
    expect(result).toEqual({ confidence: 'SURE', hasReferenceConflict: false })
  })

  it('rates amount plus name or IBAN as CHECK', () => {
    expect(assessBankSuggestion(suggestion('RE-1', ['AMOUNT_EXACT', 'NAME_SIMILAR']), 'Danke').confidence).toBe('CHECK')
    expect(assessBankSuggestion(suggestion('RE-1', ['AMOUNT_EXACT', 'IBAN_SEEN_BEFORE']), null).confidence).toBe('CHECK')
  })

  it('rates name-only or amount-only as WEAK', () => {
    expect(assessBankSuggestion(suggestion('RE-1', ['NAME_SIMILAR']), 'Anzahlung Winterreifen').confidence).toBe('WEAK')
    expect(assessBankSuggestion(suggestion('RE-1', ['AMOUNT_EXACT']), 'Werkstatt Danke').confidence).toBe('WEAK')
  })

  it('flags a different invoice number in the reference as conflict and WEAK', () => {
    const result = assessBankSuggestion(suggestion('RE-2026-0010', ['NAME_SIMILAR']), 'RE-2026-0009 Anzahlung')
    expect(result).toEqual({ confidence: 'WEAK', hasReferenceConflict: true })
    expect(findOtherInvoiceNumber('RE-2026-0009 Anzahlung', 'RE-2026-0010')).toBe('RE-2026-0009')
  })
})

describe('canConfirmWithEnter', () => {
  it('blocks weak suggestions unless explicitly selected', () => {
    const weak = { confidence: 'WEAK' as const, hasReferenceConflict: false }
    expect(canConfirmWithEnter(weak, false)).toBe(false)
    expect(canConfirmWithEnter(weak, true)).toBe(true)
    expect(canConfirmWithEnter({ confidence: 'CHECK', hasReferenceConflict: false }, false)).toBe(true)
    expect(canConfirmWithEnter(null, true)).toBe(false)
  })
})
