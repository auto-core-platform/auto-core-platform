import { describe, expect, it } from 'vitest'
import { isOpenBankTransaction, isPartiallyAllocated, type BankTransactionItem } from './useBankReconciliation'

function tx(status: BankTransactionItem['status'], unallocated: string): BankTransactionItem {
  return { status, unallocated_amount: unallocated } as BankTransactionItem
}

describe('bank transaction open state (AUT-1313)', () => {
  it('treats unmatched and partially allocated credits as open work', () => {
    expect(isOpenBankTransaction(tx('UNMATCHED', '251.40'))).toBe(true)
    expect(isOpenBankTransaction(tx('MATCHED', '47.40'))).toBe(true)
    expect(isPartiallyAllocated(tx('MATCHED', '47.40'))).toBe(true)
  })

  it('does not treat fully allocated, ignored or missing credits as open work', () => {
    expect(isOpenBankTransaction(tx('MATCHED', '0.00'))).toBe(false)
    expect(isOpenBankTransaction(tx('IGNORED', '10.00'))).toBe(false)
    expect(isOpenBankTransaction(null)).toBe(false)
    expect(isPartiallyAllocated(tx('UNMATCHED', '251.40'))).toBe(false)
  })
})
