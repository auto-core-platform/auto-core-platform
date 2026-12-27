import { describe, expect, it } from 'vitest'
import { isReversibleCost, parseNetAmount, toCostInput } from './vehicle-cost-form'

const entry = (over: Record<string, unknown>) =>
  ({ id: 'e', entry_type: 'ADJUSTMENT', amount: '1', posting_date: '', notes: null, ...over }) as never

describe('vehicle cost form (AUT-1706)', () => {
  it.each([
    ['350', 350],
    ['350,50', 350.5],
    [' 12.5 ', 12.5],
    ['0', null],
    ['-5', null],
    ['1,234', null],
    ['abc', null],
    ['', null],
  ])('parses net amount %j as %j', (text, expected) => {
    expect(parseNetAmount(text)).toBe(expected)
  })

  it('WHEN the amount is invalid THEN no request body is built', () => {
    expect(toCostInput({ kind: 'COST', amount: 'x', category: 'PAINT', supplier: '', documentReference: '', postingDate: '', notes: '' })).toBeNull()
  })

  it('drops blank optional fields from the request body', () => {
    expect(
      toCostInput({ kind: 'COST', amount: '350', category: 'PAINT', supplier: ' ', documentReference: 'RE-1', postingDate: '', notes: '' }),
    ).toEqual({ amount: 350, category: 'PAINT', supplier: undefined, documentReference: 'RE-1', postingDate: undefined, notes: undefined })
  })

  it('offers cancellation only for a booked cost that no entry has cancelled', () => {
    const cost = entry({ id: 'c1', cost_category: 'PAINT' })
    const storno = entry({ id: 'c2', cost_category: 'PAINT', reversal_of_id: 'c1', amount: '-1' })
    expect(isReversibleCost(cost, [cost])).toBe(true)
    expect(isReversibleCost(cost, [cost, storno])).toBe(false)
    expect(isReversibleCost(storno, [cost, storno])).toBe(false)
    expect(isReversibleCost(entry({ id: 'w', entry_type: 'WORKSHOP_COST' }), [])).toBe(false)
  })
})
