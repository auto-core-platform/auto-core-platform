import { describe, expect, it } from 'vitest'
import { bankTransactionHref, openBankAmountHref } from './bank-transaction-links'

describe('bank transaction links (AUT-2931)', () => {
  it('opens a transaction on the tab of its status', () => {
    expect(bankTransactionHref('t1', 'MATCHED')).toBe('/finance/bank-reconciliation?status=MATCHED&tx=t1')
    expect(bankTransactionHref('t1', 'IGNORED')).toBe('/finance/bank-reconciliation?status=IGNORED&tx=t1')
    expect(bankTransactionHref('t1', 'UNMATCHED')).toBe('/finance/bank-reconciliation?tx=t1')
    expect(bankTransactionHref('t1', null)).toBe('/finance/bank-reconciliation?tx=t1')
  })

  it('passes the outstanding amount as search, in the language format', () => {
    expect(openBankAmountHref('1250.50', 'de')).toBe('/finance/bank-reconciliation?q=1250%2C50')
    expect(openBankAmountHref('1250.5', 'en')).toBe('/finance/bank-reconciliation?q=1250.50')
  })

  it('opens the plain list without an open amount', () => {
    expect(openBankAmountHref(undefined, 'de')).toBe('/finance/bank-reconciliation')
    expect(openBankAmountHref('0.00', 'de')).toBe('/finance/bank-reconciliation')
  })
})
