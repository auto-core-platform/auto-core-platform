import { describe, expect, it } from 'vitest'
import { findLineProblem } from './sales-order-line-problem'

const ok = { description: 'Filter', quantity: 1, unit_price: 10 }

describe('findLineProblem (AUT-3358)', () => {
  const noText = () => ''

  it('returns nothing for valid lines and for no lines', () => {
    expect(findLineProblem([ok], noText)).toBeNull()
    expect(findLineProblem([], noText)).toBeNull()
  })

  it.each([
    ['quantity', '', { fieldId: 'line-1-quantity', reasonKey: 'orders.detail.leave.quantityMissing' }],
    ['unit_price', ' ', { fieldId: 'line-1-price', reasonKey: 'orders.detail.leave.priceMissing' }],
    ['quantity', 'abc', { fieldId: 'line-1-quantity', reasonKey: 'lineNumber.format', columnKey: 'orders.create.columns.qty' }],
  ])('names the line and why the typed %s "%s" is no number', (key, text, expected) => {
    expect(findLineProblem([ok, { ...ok, [key]: Number.NaN }], () => text)).toEqual({ line: 2, ...expected })
  })

  it.each([
    [{ description: ' ' }, 'line-0-description', 'descriptionRequired'],
    [{ quantity: 0 }, 'line-0-quantity', 'quantityPositive'],
    [{ unit_price: -1 }, 'line-0-price', 'priceNegative'],
    [{ line_discount_type: 'PERCENTAGE' as const, line_discount_value: 101 }, 'line-0-discount', 'discountInvalid'],
  ])('points at the input of %o', (change, fieldId, error) => {
    expect(findLineProblem([{ ...ok, ...change }], noText)).toEqual({
      line: 1,
      fieldId,
      reasonKey: `orders.create.errors.${error}`,
    })
  })
})
