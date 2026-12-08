import { describe, expect, it } from 'vitest'
import type { BankSuggestion } from '@/api/useBankReconciliation'
import { findCombinedInvoiceIds, planBankAllocations } from './bank-suggestion-combination'

function suggestion(invoiceId: string, invoiceNumber: string, outstandingAmount: string): BankSuggestion {
  return {
    invoiceId,
    invoiceNumber,
    outstandingAmount,
    suggestedAmount: outstandingAmount,
    remainingInvoiceAmount: '0.00',
    unallocatedTransferAmount: '0.00',
    score: 90,
    reasons: [],
  }
}

const SIX = suggestion('inv-6', 'RE-2026-0006', '204.00')
const EIGHT = suggestion('inv-8', 'RE-2026-0008', '47.40')
const FOUR = suggestion('inv-4', 'RE-2026-0004', '90.00')

describe('findCombinedInvoiceIds', () => {
  it('combines the invoices named in the reference when their open amounts equal the transfer', () => {
    expect(
      findCombinedInvoiceIds([SIX, EIGHT, FOUR], 're-2026-0006 und RE-2026-0008', '251.40'),
    ).toEqual(['inv-6', 'inv-8'])
  })

  it('returns nothing when the amounts do not add up, or fewer than two invoices are named', () => {
    expect(findCombinedInvoiceIds([SIX, EIGHT], 'RE-2026-0006 und RE-2026-0008', '250.00')).toEqual([])
    expect(findCombinedInvoiceIds([SIX, EIGHT], 'RE-2026-0006', '251.40')).toEqual([])
    expect(findCombinedInvoiceIds([SIX, EIGHT], null, '251.40')).toEqual([])
  })
})

describe('planBankAllocations', () => {
  it('sums the checked invoices and leaves the rest of the transfer', () => {
    const plan = planBankAllocations([SIX, EIGHT, FOUR], ['inv-6', 'inv-8'], '300.00')
    expect(plan.allocations.map((a) => [a.invoiceId, a.amount])).toEqual([
      ['inv-6', '204.00'],
      ['inv-8', '47.40'],
    ])
    expect(plan.totalCents).toBe(25140)
    expect(plan.remainingCents).toBe(4860)
    expect(plan.overflow).toBe(false)
  })

  it('caps the last invoice at the transfer remainder and flags invoices that get nothing', () => {
    const capped = planBankAllocations([SIX, EIGHT], ['inv-6', 'inv-8'], '210.00')
    expect(capped.allocations.map((a) => a.amount)).toEqual(['204.00', '6.00'])
    const overflow = planBankAllocations([SIX, EIGHT, FOUR], ['inv-6', 'inv-8', 'inv-4'], '204.00')
    expect(overflow.overflow).toBe(true)
    expect(overflow.allocations).toHaveLength(1)
  })

  it('has no allocations when nothing is checked', () => {
    expect(planBankAllocations([SIX], [], '10.00')).toMatchObject({ allocations: [], remainingCents: 1000 })
  })
})
