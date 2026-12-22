import { describe, expect, it } from 'vitest'
import { findLineProblem } from './sales-order-line-problem'

const ok = { description: 'Filter', quantity: 1, unit_price: 10 }

describe('findLineProblem (AUT-3358)', () => {
  it('returns nothing for valid lines and for no lines', () => {
    expect(findLineProblem([ok])).toBeNull()
    expect(findLineProblem([])).toBeNull()
  })

  it('names the line and the empty quantity field', () => {
    expect(findLineProblem([ok, { ...ok, quantity: '' as unknown as number }])).toEqual({
      line: 2,
      fieldId: 'line-1-quantity',
      reasonKey: 'orders.detail.leave.quantityMissing',
    })
  })

  it.each([
    [{ description: ' ' }, 'line-0-description', 'descriptionRequired'],
    [{ quantity: 0 }, 'line-0-quantity', 'quantityPositive'],
    [{ unit_price: -1 }, 'line-0-price', 'priceNegative'],
    [{ line_discount_type: 'PERCENTAGE' as const, line_discount_value: 101 }, 'line-0-discount', 'discountInvalid'],
  ])('points at the input of %o', (change, fieldId, error) => {
    expect(findLineProblem([{ ...ok, ...change }])).toEqual({
      line: 1,
      fieldId,
      reasonKey: `orders.create.errors.${error}`,
    })
  })
})
