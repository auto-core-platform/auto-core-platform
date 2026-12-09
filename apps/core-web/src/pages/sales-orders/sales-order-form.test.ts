import { describe, expect, it } from 'vitest'
import { getLineErrors, hasInvalidLines, orderItemsToForm, toItemsPayload } from './sales-order-form'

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
      { order_item_id: 'l1', catalog_item_id: 'c1', description: 'Öl', quantity: 2, unit_price: 9.5, tax_rate: 20 },
      { order_item_id: 'l2', description: 'Arbeit', quantity: 1, unit_price: 5 },
    ])
  })

  it('saves lines only, with ids, so customer and notes are never overwritten', () => {
    const payload = toItemsPayload({
      customer_id: 'cust-1',
      notes: 'stale',
      items: [{ order_item_id: 'l1', description: 'Öl', quantity: 3, unit_price: 9.5 }],
    })
    expect(payload).toEqual({ items: [{ id: 'l1', description: 'Öl', quantity: 3, unit_price: 9.5 }] })
  })
})
