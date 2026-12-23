import { describe, expect, it } from 'vitest'
import {
  addableDraftLines,
  formatAmountInput,
  newDraftLine,
  toApiDraftLine,
  validateDraftLine,
} from './credit-note-draft-lines'

const remaining = { remainingQuantity: '2.000', remainingNet: '100.00' }
const amountLine = (netAmount: string) => ({ originalItemId: 'a', quantity: '0', netAmount })

describe('credit note draft lines', () => {
  it('formats the stored net amount for editing', () => {
    expect(formatAmountInput('1048.5')).toBe('1048,50')
  })

  it.each([
    ['100,00', null],
    ['100,01', 'creditNotes.validation.exceedsRemainingAmount'],
    ['0', 'creditNotes.validation.invalidAmount'],
    ['', 'creditNotes.validation.invalidAmount'],
  ])('WHEN the net amount is %j THEN the limit is the remaining net', (typed, key) => {
    expect(validateDraftLine(amountLine(typed), remaining)?.key ?? null).toBe(key)
  })

  it('checks a quantity line against the remaining quantity', () => {
    expect(validateDraftLine({ originalItemId: 'a', quantity: '3' }, remaining)?.key).toBe(
      'creditNotes.validation.exceedsRemaining',
    )
  })

  it('sends the typed amount with a dot and two decimals', () => {
    expect(toApiDraftLine(amountLine('50'))).toEqual({ originalItemId: 'a', netAmount: '50.00' })
    expect(toApiDraftLine({ originalItemId: 'a', quantity: '0,5' })).toEqual({ originalItemId: 'a', quantity: '0.5' })
  })

  it('adds a line of the same kind as the draft', () => {
    expect(newDraftLine([amountLine('1')], 'b')).toEqual({ originalItemId: 'b', quantity: '', netAmount: '' })
    expect(newDraftLine([{ originalItemId: 'a', quantity: '1' }], 'b')).toEqual({ originalItemId: 'b', quantity: '' })
  })

  it('offers only unused lines with something left; no negative line for a price reduction', () => {
    const items = [{ id: 'a' }, { id: 'b' }, { id: 'used-up' }, { id: 'no-net' }, { id: 'negative' }]
    const balances = new Map([
      ['a', remaining],
      ['b', remaining],
      ['used-up', { remainingQuantity: '0.000', remainingNet: '0.00' }],
      // Free of charge, or fully reduced by an earlier price reduction: the quantity stays, the money is gone.
      ['no-net', { remainingQuantity: '1.000', remainingNet: '0.00' }],
      ['negative', { remainingQuantity: '1.000', remainingNet: '-50.00' }],
    ])
    expect(addableDraftLines([amountLine('1')], items, balances)).toEqual([{ id: 'b' }])
    expect(addableDraftLines([{ originalItemId: 'a', quantity: '1' }], items, balances)).toEqual([
      { id: 'b' },
      { id: 'negative' },
    ])
  })
})
