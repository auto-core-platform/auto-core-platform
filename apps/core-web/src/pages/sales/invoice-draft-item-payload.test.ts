import { describe, expect, it } from 'vitest'

import { globalDiscountPayload, invoiceEditorLineToPayloadItem } from './invoice-draft-item-payload'

const line = { description: 'Arbeit', quantity: 1, unit_price: 100, tax_rate: 20 }

describe('invoice draft discount payload (AUT-3341)', () => {
  it('sends a set or changed line discount and "none" once it is removed', () => {
    expect(invoiceEditorLineToPayloadItem({ ...line, line_discount_type: 'PERCENTAGE', line_discount_value: 5 }))
      .toMatchObject({ lineDiscountType: 'PERCENTAGE', lineDiscountValue: 5 })
    expect(invoiceEditorLineToPayloadItem({ ...line, line_discount_type: 'PERCENTAGE', line_discount_value: '' }))
      .toMatchObject({ lineDiscountType: null, lineDiscountValue: null })
  })

  it('leaves the stored discount alone for a line without one or with unreadable text', () => {
    expect(invoiceEditorLineToPayloadItem(line)).not.toHaveProperty('lineDiscountType')
    expect(invoiceEditorLineToPayloadItem({ ...line, line_discount_type: 'PERCENTAGE', line_discount_value: Number.NaN }))
      .not.toHaveProperty('lineDiscountType')
  })

  it('sends the invoice discount, "none" after removing it and nothing when there never was one', () => {
    expect(globalDiscountPayload({ type: 'FLAT_AMOUNT', value: 12.5 })).toEqual({ globalDiscountType: 'FLAT_AMOUNT', globalDiscountValue: 12.5 })
    expect(globalDiscountPayload({ type: 'FLAT_AMOUNT', value: '' })).toEqual({ globalDiscountType: null, globalDiscountValue: null })
    expect(globalDiscountPayload(null)).toEqual({})
  })
})
