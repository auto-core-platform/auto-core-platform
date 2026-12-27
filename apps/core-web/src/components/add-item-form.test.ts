import { describe, expect, it } from 'vitest'

import { describeAddItemFieldErrors, liveAddItemErrors, validateAddItem } from './add-item-form'

const valid = { sku: ' A-1 ', name: ' Filter ', cost_price: '5', retail_price: '9.5' }

describe('validateAddItem', () => {
  it('trims and returns numeric prices', () => {
    expect(validateAddItem(valid).input).toEqual({ sku: 'A-1', name: 'Filter', cost_price: 5, retail_price: 9.5 })
  })

  it('rejects blank fields after trimming and negative prices', () => {
    const { errors, input } = validateAddItem({ sku: '', name: '   ', cost_price: '-5', retail_price: '' })
    expect(input).toBeUndefined()
    expect(errors).toEqual({ sku: 'required', name: 'required', cost_price: 'priceMin', retail_price: 'required' })
  })

  it('takes a purchase price with 4 decimals and marks 5 (AUT-3264)', () => {
    expect(validateAddItem({ ...valid, cost_price: '0.034' }).input?.cost_price).toBe(0.034)
    expect(validateAddItem({ ...valid, cost_price: '12.345' }).input?.cost_price).toBe(12.345)
    expect(validateAddItem({ ...valid, cost_price: '0.03456' }).errors).toEqual({ cost_price: 'tooPrecise' })
    expect(liveAddItemErrors({}, '0.03456')).toEqual({ cost_price: 'tooPrecise' })
    expect(liveAddItemErrors({}, '12.345')).toEqual({})
  })

  it('accepts a price of zero', () => {
    expect(validateAddItem({ ...valid, cost_price: '0' }).errors).toEqual({})
  })
})

describe('describeAddItemFieldErrors', () => {
  it('marks the SKU for a 409', () => {
    expect(describeAddItemFieldErrors({ status: 409 })).toEqual({ sku: 'skuTaken' })
  })

  it('marks no field for the similar-number refusal, which the dialog asks to confirm (AUT-3130)', () => {
    expect(describeAddItemFieldErrors({ status: 409, data: { code: 'INVENTORY_ITEM_SKU_SIMILAR' } })).toEqual({})
  })

  it('marks the fields a 400 names', () => {
    const error = { status: 400, data: { message: ['cost_price must not be less than 0', 'unknown_field bad'] } }
    expect(describeAddItemFieldErrors(error)).toEqual({ cost_price: 'priceMin' })
  })

  it('marks nothing for a lost response', () => {
    expect(describeAddItemFieldErrors(new Error('network'))).toEqual({})
  })
})
