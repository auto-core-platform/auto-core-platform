import { describe, expect, it } from 'vitest'
import {
  calculateOrderDiscount,
  calculateOrderSubtotal,
  calculateOrderTotal,
  EMPTY_LINE_DISCOUNT,
  getLineErrors,
  hasInvalidLines,
  lineDiscountPayload,
  orderItemsToForm,
} from './sales-order-form'

const ok = { description: 'Filter', quantity: 1, unit_price: 0, tax_rate: 20 }

describe('getLineErrors', () => {
  it('accepts a valid line, including a price of 0', () => {
    expect(getLineErrors(ok)).toEqual({})
    expect(hasInvalidLines([ok])).toBe(false)
  })

  it.each([
    [{ quantity: 0 }, { quantity: 'quantityPositive' }],
    [{ quantity: -3 }, { quantity: 'quantityPositive' }],
    [{ quantity: Number.NaN }, { quantity: 'quantityPositive' }],
    [{ unit_price: -10 }, { unit_price: 'priceNegative' }],
    [{ description: '   ' }, { description: 'descriptionRequired' }],
  ])('flags %j', (patch, expected) => {
    expect(getLineErrors({ ...ok, ...patch })).toEqual(expected)
    expect(hasInvalidLines([ok, { ...ok, ...patch }])).toBe(true)
  })
})

describe('order lines of a stored order (AUT-1620)', () => {
  it('maps stored lines to form rows that keep their server id', () => {
    expect(
      orderItemsToForm([
        { id: 'l1', catalog_item_id: 'c1', description: 'Öl', quantity: '2.000', unit_price: '9.50', tax_rate: '20' },
        { id: 'l2', catalog_item_id: null, description: 'Arbeit', quantity: 1, unit_price: 5 },
      ]),
    ).toEqual([
      { order_item_id: 'l1', catalog_item_id: 'c1', description: 'Öl', quantity: 2, unit_price: 9.5, tax_rate: 20, ...EMPTY_LINE_DISCOUNT },
      { order_item_id: 'l2', description: 'Arbeit', quantity: 1, unit_price: 5, ...EMPTY_LINE_DISCOUNT },
    ])
  })

  it('takes a percent value typed into a stored line without a discount (AUT-3353)', () => {
    const [row] = orderItemsToForm([{ id: 'l1', description: 'Arbeit', quantity: 1, unit_price: 50 }])
    const typed = { ...row, line_discount_value: '10' }
    expect(getLineErrors(typed)).toEqual({})
    expect(lineDiscountPayload(typed)).toEqual({ line_discount_type: 'PERCENTAGE', line_discount_value: 10 })
    expect(lineDiscountPayload(row)).toEqual({})
  })
})

describe('line discount', () => {
  const line = { ...ok, quantity: 2, unit_price: 50 }

  it('applies 10 percent per line and sums list value, discount and total', () => {
    const items = [{ ...line, line_discount_type: 'PERCENTAGE' as const, line_discount_value: 10 }, line]
    expect(calculateOrderSubtotal(items)).toBe(200)
    expect(calculateOrderDiscount(items)).toBe(10)
    expect(calculateOrderTotal(items)).toBe(190)
  })

  it('applies a flat amount, parsed from an input string', () => {
    const items = [{ ...line, line_discount_type: 'FLAT_AMOUNT' as const, line_discount_value: '15.50' }]
    expect(calculateOrderDiscount(items)).toBe(15.5)
    expect(calculateOrderTotal(items)).toBe(84.5)
  })

  it('sends both fields only when a value is entered', () => {
    expect(lineDiscountPayload({ ...line, line_discount_type: 'PERCENTAGE', line_discount_value: '' })).toEqual({})
    expect(lineDiscountPayload(line)).toEqual({})
    expect(lineDiscountPayload({ ...line, line_discount_type: 'PERCENTAGE', line_discount_value: '10' })).toEqual({
      line_discount_type: 'PERCENTAGE',
      line_discount_value: 10,
    })
  })

  it.each([
    ['PERCENTAGE', 100.5],
    ['PERCENTAGE', 0],
    ['PERCENTAGE', -5],
    ['FLAT_AMOUNT', 100.01],
  ] as const)('flags %s %s as invalid', (type, value) => {
    expect(getLineErrors({ ...line, line_discount_type: type, line_discount_value: value })).toEqual({
      discount: 'discountInvalid',
    })
  })

  it('accepts 100 percent, a flat amount equal to the line and an empty value', () => {
    expect(getLineErrors({ ...line, line_discount_type: 'PERCENTAGE', line_discount_value: 100 })).toEqual({})
    expect(getLineErrors({ ...line, line_discount_type: 'FLAT_AMOUNT', line_discount_value: 100 })).toEqual({})
    expect(getLineErrors({ ...line, line_discount_type: 'PERCENTAGE', line_discount_value: '' })).toEqual({})
  })

  it('flags more than two decimals and ignores an invalid discount in the totals', () => {
    const bad = { ...line, line_discount_type: 'PERCENTAGE' as const, line_discount_value: '10.555' }
    expect(getLineErrors(bad)).toEqual({ discount: 'discountInvalid' })
    const over = { ...line, line_discount_type: 'PERCENTAGE' as const, line_discount_value: 150 }
    expect(calculateOrderDiscount([over])).toBe(0)
    expect(calculateOrderTotal([over])).toBe(100)
  })
})

describe('orderItemsToForm labor lines (AUT-4369)', () => {
  it('keeps the labor mark of a stored line so the next save does not clear it', () => {
    const stored = { id: 'i1', description: 'Felge richten', quantity: '1.5', unit_price: '90' }
    expect(orderItemsToForm([{ ...stored, is_labor: true }])[0].is_labor).toBe(true)
    expect(orderItemsToForm([{ ...stored, is_labor: false }])[0]).not.toHaveProperty('is_labor')
  })
})
