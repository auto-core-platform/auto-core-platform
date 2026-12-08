// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { validatePartRequest } from './part-request'

describe('validatePartRequest', () => {
  it('requires a part number', () => {
    expect(validatePartRequest({ itemNo: '  ', description: 'Oil filter', qty: '1' })).toBe(
      'itemNoRequired',
    )
  })

  it('requires a description', () => {
    expect(validatePartRequest({ itemNo: 'OIL-01', description: '  ', qty: '1' })).toBe(
      'descriptionRequired',
    )
  })

  it('rejects quantities below 0.01', () => {
    expect(validatePartRequest({ itemNo: 'OIL-01', description: 'Oil filter', qty: '0' })).toBe(
      'quantityMin',
    )
  })

  it('rejects non-numeric quantities', () => {
    expect(validatePartRequest({ itemNo: 'OIL-01', description: 'Oil filter', qty: 'abc' })).toBe(
      'quantityMin',
    )
  })

  it('accepts a valid request and returns null', () => {
    expect(validatePartRequest({ itemNo: 'OIL-01', description: 'Oil filter', qty: '2' })).toBeNull()
  })

  it('rejects a quantity above the cap', () => {
    expect(validatePartRequest({ itemNo: 'OIL-01', description: 'Oil filter', qty: '100000000' })).toBe(
      'quantityMax',
    )
    expect(validatePartRequest({ itemNo: 'OIL-01', description: 'Oil filter', qty: '999' })).toBeNull()
  })

  it('rejects more than three decimal places', () => {
    expect(validatePartRequest({ itemNo: 'OIL-01', description: 'Oil filter', qty: '1.2345' })).toBe(
      'quantityDecimals',
    )
  })
})
