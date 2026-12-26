import { describe, expect, it } from 'vitest'
import type { BankSuggestion } from '@/api/useBankReconciliation'
import { assessBankSuggestion, canConfirmWithEnter, findOtherInvoiceNumber, countTiedTopSuggestions } from './bank-suggestion-confidence'
import { bankSuggestionFixture } from '@/test/bank-suggestions'

function suggestion(invoiceNumber: string, codes: string[]): BankSuggestion {
  return {
    invoiceId: invoiceNumber,
    invoiceNumber,
    customerName: 'Gerhard Moser',
    invoiceDate: '2026-11-01',
    dueDate: '2026-11-15',
    outstandingAmount: '10.00',
    suggestedAmount: '10.00',
    remainingInvoiceAmount: '0.00',
    unallocatedTransferAmount: '0.00',
    score: 1,
    reasons: codes.map((code) => ({ code, value: 'x' })) as BankSuggestion['reasons'],
  }
}

describe('assessBankSuggestion', () => {
  it.each([
    ['RE-2026-0042', ['INVOICE_NO_IN_REFERENCE'], 'Rechnung RE-2026-0042', 'SURE', false],
    ['RE-2026-0042', ['INVOICE_NO_IN_REFERENCE'], 'RE-2026-0042 Auftrag WO-2026-0017', 'SURE', false],
    ['RE-2026-0042', ['INVOICE_NO_IN_REFERENCE'], 'Anzahlung KV-2026-0012 / RE-2026-0042', 'SURE', false],
    ['RE-2026-0042', ['INVOICE_NO_IN_REFERENCE'], 'Kaufvertrag VS-2026-0003 RE-2026-0042', 'SURE', false],
    ['RE-2026-0042', ['INVOICE_NO_IN_REFERENCE'], 'VP-2026-0001 TR-2026-0002 RE-2026-0042', 'SURE', false],
    ['RE-1', ['AMOUNT_EXACT', 'NAME_SIMILAR'], 'Danke', 'CHECK', false],
    ['RE-1', ['AMOUNT_EXACT', 'IBAN_SEEN_BEFORE'], null, 'CHECK', false],
    ['RE-1', ['SKONTO_AMOUNT', 'IBAN_MATCHES_VENDOR'], null, 'CHECK', false],
    ['RE-1', ['PAYMENT_ALREADY_RECORDED', 'NAME_SIMILAR'], null, 'CHECK', false],
    ['RE-1', ['IBAN_MATCHES_VENDOR'], null, 'WEAK', false],
    ['RE-2026-0076', ['INVOICE_NO_AMBIGUOUS'], 'Rechnung 76', 'CHECK', false],
    ['RE-2026-0076', ['AMOUNT_EXACT', 'PLATE_IN_REFERENCE'], 'W-123UA', 'CHECK', false],
    ['RE-2026-0076', ['AMOUNT_EXACT', 'ORDER_NO_IN_REFERENCE'], 'WO-2026-0010', 'CHECK', false],
    ['RE-2026-0076', ['PLATE_IN_REFERENCE'], 'W-123UA', 'WEAK', false],
    ['RE-1', ['NAME_SIMILAR'], 'Anzahlung Winterreifen', 'WEAK', false],
    ['RE-1', ['AMOUNT_EXACT'], 'Werkstatt Danke', 'WEAK', false],
    ['RE-2026-0010', ['NAME_SIMILAR'], 'RE-2026-0009 Anzahlung', 'WEAK', true],
    ['RE-2026-0010', ['INVOICE_NO_IN_REFERENCE'], 'RE-2026-0010 und RE-2026-0009', 'SURE', false],
    ['RE-2026-0021', ['INVOICE_NO_IN_REFERENCE'], 'RE-2026-0048 und RE-2026-0021', 'SURE', false],
    ['RE-2026-0021', ['INVOICE_NO_IN_REFERENCE'], 'RE-2026-0048 und RE 2026 0021', 'SURE', false],
    ['RE-2026-0021', ['INVOICE_NO_IN_REFERENCE'], 'RE-2026-0048 und RG 2026/0021', 'SURE', false],
    ['RE-2026-0021', ['AMOUNT_EXACT', 'NAME_SIMILAR'], 'RE-2026-0048 und RE-2026-0049', 'WEAK', true],
  ])('%s %j with reference %j -> %s (conflict %s)', (number, codes, reference, confidence, conflict) => {
    expect(assessBankSuggestion(suggestion(number, codes), reference)).toEqual({
      confidence,
      hasReferenceConflict: conflict,
    })
  })

  it('reports no conflict when the suggested invoice is named among others', () => {
    expect(findOtherInvoiceNumber('RE-2026-0048 und RE-2026-0021', 'RE-2026-0021')).toBeNull()
  })

  it('names the conflicting invoice number', () => {
    expect(findOtherInvoiceNumber('RE-2026-0009 Anzahlung', 'RE-2026-0010')).toBe('RE-2026-0009')
  })
})

describe('canConfirmWithEnter', () => {
  it.each([
    ['WEAK', false, false],
    ['WEAK', true, true],
    ['CHECK', false, true],
    ['SURE', false, true],
  ] as const)('%s explicit=%s -> %s', (confidence, explicit, expected) => {
    expect(canConfirmWithEnter({ confidence, hasReferenceConflict: false }, explicit)).toBe(expected)
  })

  it('never confirms without a suggestion', () => {
    expect(canConfirmWithEnter(null, true)).toBe(false)
  })
})

describe('countTiedTopSuggestions (AUT-2917)', () => {
  const withScores = (...scores: number[]) =>
    scores.map((score, index) => bankSuggestionFixture(`inv-${index}`, `RE-${index}`, '1.00', score))

  it('counts the suggestions that share the top score', () => {
    expect(countTiedTopSuggestions(withScores(25, 25, 5))).toBe(2)
    expect(countTiedTopSuggestions(withScores(20, 20, 20))).toBe(3)
  })

  it('is 0 for a clear best match, a single one or none', () => {
    expect(countTiedTopSuggestions(withScores(25, 20, 20))).toBe(0)
    expect(countTiedTopSuggestions(withScores(25))).toBe(0)
    expect(countTiedTopSuggestions([])).toBe(0)
  })
})
