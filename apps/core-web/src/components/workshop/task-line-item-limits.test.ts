import { describe, expect, it } from 'vitest'
import { exceedsLineItemLimit, lineItemLimitErrorId } from './task-line-item-limits'

describe('task line item limits', () => {
  it.each([
    ['qty', 9_999_999.999, false],
    ['qty', 1e15, true],
    ['price', 99_999_999.99, false],
    ['price', 99_999_999_999, true],
    ['hours', 99_999_999.99, false],
    ['hours', 100_000_000, true],
  ] as const)('%s %s exceeds=%s', (field, value, expected) => {
    expect(exceedsLineItemLimit(field, value)).toBe(expected)
  })

  it('builds a stable error id per row and field', () => {
    expect(lineItemLimitErrorId('a', 'price')).toBe('line-limit-a-price')
  })
})
