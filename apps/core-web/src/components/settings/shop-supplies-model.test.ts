import { describe, expect, it } from 'vitest'

import { buildShopSuppliesPayload, validateShopSupplies, type ShopSuppliesForm } from './shop-supplies-model'

const form = (patch: Partial<ShopSuppliesForm> = {}): ShopSuppliesForm => ({
  enabled: true,
  percent: '5',
  base: 'BOTH',
  capNet: '',
  revenueGroup: '',
  ...patch,
})

describe('shop supplies form', () => {
  it('requires a percent only while enabled', () => {
    expect(validateShopSupplies(form({ percent: '' })).percent).toBe('required')
    expect(validateShopSupplies(form({ percent: '', enabled: false }))).toEqual({})
  })

  it('rejects out-of-range percent and negative cap', () => {
    expect(validateShopSupplies(form({ percent: '120' })).percent).toBe('range')
    expect(validateShopSupplies(form({ percent: 'abc' })).percent).toBe('range')
    expect(validateShopSupplies(form({ capNet: '-1' })).capNet).toBe('range')
  })

  it('builds a payload with decimal commas and null for blank values', () => {
    expect(buildShopSuppliesPayload('le-1', form({ percent: '2,5', capNet: '40,00' }))).toMatchObject({
      id: 'le-1',
      shopSuppliesPercent: 2.5,
      shopSuppliesCapNet: 40,
      shopSuppliesRevenueGroup: null,
    })
    expect(buildShopSuppliesPayload('le-1', form({ capNet: '' })).shopSuppliesCapNet).toBeNull()
  })
})
