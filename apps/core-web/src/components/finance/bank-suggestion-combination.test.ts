import { describe, expect, it } from 'vitest'
import { bankSuggestionFixture as suggestion } from '@/test/bank-suggestions'
import { findCombinedInvoiceIds, findNamedDifference, planBankAllocations } from './bank-suggestion-combination'

const SIX = suggestion('inv-6', 'RE-2026-0006', '204.00')
const EIGHT = suggestion('inv-8', 'RE-2026-0008', '47.40')
const FOUR = suggestion('inv-4', 'RE-2026-0004', '90.00')
const TEN = suggestion('inv-10', 'RE-2026-0010', '47.40')

describe('findCombinedInvoiceIds', () => {
  it.each([
    ['case-insensitive reference naming both', [SIX, EIGHT, FOUR], 're-2026-0006 und RE-2026-0008', '251.40', ['inv-6', 'inv-8']],
    ['amounts do not add up', [SIX, EIGHT], 'RE-2026-0006 und RE-2026-0008', '250.00', []],
    ['only one invoice named', [SIX, EIGHT], 'RE-2026-0006', '251.40', []],
    ['no reference', [SIX, EIGHT], null, '251.40', []],
    ['shorter number is not a whole-number match', [SIX, TEN], 'RE-2026-0006 und RE-2026-001', '251.40', []],
    ['number inside a longer one is not matched', [SIX, EIGHT], 'XRE-2026-0006 und RE-2026-00080', '251.40', []],
  ])('%s', (_name, suggestions, reference, available, expected) => {
    expect(findCombinedInvoiceIds(suggestions, reference, available)).toEqual(expected)
  })
})

describe('findNamedDifference', () => {
  const reference = 'RE-2026-0006, RE-2026-0008'
  it.each([
    ['named invoices exceed the transfer', reference, '250.00', { sumCents: 25140, differenceCents: 140 }],
    ['named invoices fall short of the transfer', reference, '260.00', { sumCents: 25140, differenceCents: -860 }],
    ['sum matches', reference, '251.40', null],
    ['only one invoice named', 'RE-2026-0006', '250.00', null],
  ])('%s', (_name, text, available, expected) => {
    expect(findNamedDifference([SIX, EIGHT, FOUR], text, available)).toEqual(expected)
  })
})

describe('planBankAllocations', () => {
  it.each([
    ['sums checked invoices, rest stays', ['inv-6', 'inv-8'], '300.00', ['204.00', '47.40'], 4860, false],
    ['caps the last invoice at the transfer remainder', ['inv-6', 'inv-8'], '210.00', ['204.00', '6.00'], 0, false],
    ['flags an invoice that gets nothing', ['inv-6', 'inv-8', 'inv-4'], '251.40', ['204.00', '47.40'], 0, true],
    ['nothing checked', [], '10.00', [], 1000, false],
  ])('%s', (_name, checked, available, amounts, remainingCents, overflow) => {
    const plan = planBankAllocations([SIX, EIGHT, FOUR], checked, available)
    expect(plan.allocations.map((a) => a.amount)).toEqual(amounts)
    expect(plan.remainingCents).toBe(remainingCents)
    expect(plan.overflow).toBe(overflow)
  })
})
