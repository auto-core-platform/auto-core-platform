import { describe, expect, it } from 'vitest'
import type { BankCandidate, BankSuggestion } from '@/api/useBankReconciliation'
import { writeOffOffer } from './bank-write-off'

const limits = { smallAmount: '5.00', skontoAmount: '76.95' }

const suggestion = (over: Partial<BankSuggestion> = {}) =>
  ({
    invoiceId: 'a',
    invoiceNumber: 'RE-1',
    outstandingAmount: '2565.12',
    remainingInvoiceAmount: '51.30',
    unallocatedTransferAmount: '0.00',
    writeOffLimits: limits,
    ...over,
  }) as BankSuggestion

const single = { invoiceId: 'a', invoiceNumber: 'RE-1', amount: null }
const source = (over: Partial<Parameters<typeof writeOffOffer>[1]> = {}) => ({
  suggestions: [suggestion()],
  pick: null,
  available: '2513.82',
  ...over,
})

describe('writeOffOffer', () => {
  it('offers Skonto for the 51.30 rest of a suggestion, not the small amount', () => {
    expect(writeOffOffer(single, source())).toEqual({
      invoiceId: 'a',
      invoiceNumber: 'RE-1',
      rest: '51.30',
      reasons: ['SKONTO'],
    })
  })

  it('offers both reasons for a tiny rest', () => {
    const offer = writeOffOffer(single, source({ suggestions: [suggestion({ remainingInvoiceAmount: '2.00' })] }))
    expect(offer?.reasons).toEqual(['SKONTO', 'SMALL_AMOUNT'])
  })

  it.each([
    ['nothing stays open', { remainingInvoiceAmount: '0.00' }],
    ['transfer money is left', { unallocatedTransferAmount: '10.00' }],
    ['the rest is above both limits', { remainingInvoiceAmount: '100.00' }],
    ['the limits are unknown', { writeOffLimits: undefined }],
  ])('offers nothing when %s', (_name, over) => {
    expect(writeOffOffer(single, source({ suggestions: [suggestion(over)] }))).toBeNull()
  })

  it('works out the rest of a manually picked invoice from the typed amount', () => {
    const pick = {
      invoiceId: 'm',
      invoiceNumber: 'RE-9',
      outstandingAmount: '100.00',
      writeOffLimits: limits,
    } as BankCandidate
    const target = { invoiceId: 'm', invoiceNumber: 'RE-9', amount: '97.00' }
    expect(writeOffOffer(target, source({ pick, available: '97.00' }))?.rest).toBe('3.00')
  })

  it('offers the one open rest of a multi-invoice confirmation', () => {
    const suggestions = [
      suggestion({ outstandingAmount: '10.00' }),
      suggestion({ invoiceId: 'b', invoiceNumber: 'RE-2', outstandingAmount: '50.00' }),
    ]
    const target = {
      ...single,
      allocations: [
        { invoiceId: 'a', invoiceNumber: 'RE-1', amount: '10.00' },
        { invoiceId: 'b', invoiceNumber: 'RE-2', amount: '49.00' },
      ],
    }
    expect(writeOffOffer(target, source({ suggestions, available: '59.00' }))).toMatchObject({
      invoiceId: 'b',
      rest: '1.00',
    })
  })

  it('offers nothing without a target', () => {
    expect(writeOffOffer(null, source())).toBeNull()
  })
})
