// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { stepPartQuantity, validatePartRequest } from './part-request'

describe('validatePartRequest', () => {
  it('accepts a description-only request: the part number is optional', () => {
    expect(validatePartRequest({ itemNo: '', description: 'Ölfilter Continental', qty: '1' })).toEqual({})
  })

  it('reports every field error at once', () => {
    expect(validatePartRequest({ itemNo: '', description: '  ', qty: '0' })).toEqual({
      description: 'descriptionRequired',
      qty: 'quantityMin',
    })
  })

  it('rejects non-numeric quantities', () => {
    expect(validatePartRequest({ itemNo: '', description: 'Oil filter', qty: 'abc' })).toEqual({
      qty: 'quantityMin',
    })
  })

  it('accepts a valid request with a part number', () => {
    expect(validatePartRequest({ itemNo: 'OIL-01', description: 'Oil filter', qty: '2' })).toEqual({})
  })
})

describe('validatePartRequest quantity limits (AUT-1486)', () => {
  it('rejects a quantity above the cap', () => {
    expect(validatePartRequest({ itemNo: '', description: 'Handschuhe', qty: '100000000' })).toEqual({
      qty: 'quantityMax',
    })
    expect(validatePartRequest({ itemNo: '', description: 'Handschuhe', qty: '999' })).toEqual({})
  })

  it('rejects more than three decimal places', () => {
    expect(validatePartRequest({ itemNo: '', description: 'Handschuhe', qty: '1.2345' })).toEqual({
      qty: 'quantityDecimals',
    })
  })

  it('never steps above the cap', () => {
    expect(stepPartQuantity('999', 1)).toBe('999')
  })
})

describe('stepPartQuantity', () => {
  it('increments and never goes below 1', () => {
    expect(stepPartQuantity('1', 1)).toBe('2')
    expect(stepPartQuantity('1', -1)).toBe('1')
    expect(stepPartQuantity('', 1)).toBe('1')
    expect(stepPartQuantity('2.5', -1)).toBe('1')
  })
})
