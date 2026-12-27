import { describe, expect, it } from 'vitest'

import type { LegalEntityRecord } from '@/api/site-admin'
import {
  buildShopSuppliesPayload,
  toShopSuppliesForm,
  validateShopSupplies,
  type ShopSuppliesForm,
} from './shop-supplies-model'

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
    expect(validateShopSupplies(form({ percent: '' }), 'de').percent).toBe('required')
    expect(validateShopSupplies(form({ percent: '', enabled: false }), 'de')).toEqual({})
  })

  it('rejects out-of-range percent and negative cap', () => {
    expect(validateShopSupplies(form({ percent: '120' }), 'de').percent).toBe('range')
    expect(validateShopSupplies(form({ percent: 'abc' }), 'de').percent).toBe('range')
    expect(validateShopSupplies(form({ capNet: '-1' }), 'de').capNet).toBe('range')
  })

  it('builds a payload with decimal commas and null for blank values', () => {
    expect(buildShopSuppliesPayload('le-1', form({ percent: '2,5', capNet: '40,00' }), 'de')).toMatchObject({
      id: 'le-1',
      shopSuppliesPercent: 2.5,
      shopSuppliesCapNet: 40,
    })
    expect(buildShopSuppliesPayload('le-1', form({ capNet: '' }), 'de').shopSuppliesCapNet).toBeNull()
  })

  it('sends the revenue group only when it was changed', () => {
    const build = (revenueGroup: string, stored: string | null) =>
      buildShopSuppliesPayload('le-1', form({ revenueGroup }), 'de', stored)
    expect(build('Kleinmatrial', 'Kleinmatrial')).not.toHaveProperty('shopSuppliesRevenueGroup')
    expect(build('', null)).not.toHaveProperty('shopSuppliesRevenueGroup')
    expect(build('Teile', 'Kleinmatrial').shopSuppliesRevenueGroup).toBe('Teile')
    expect(build('', 'Teile').shopSuppliesRevenueGroup).toBeNull()
  })

  it.each([
    ['de', '1.500', 1500],
    ['de', '1500', 1500],
    ['de', '1.500,00', 1500],
    ['de', '1.200,50', 1200.5],
    ['de', '1200,50', 1200.5],
    ['en', '1,500', 1500],
    ['en', '1500', 1500],
    ['en', '1,500.00', 1500],
    ['en', '1,200.50', 1200.5],
    ['en', '1.50', 1.5],
  ])('reads the %s cap %j as %d', (language, capNet, expected) => {
    expect(validateShopSupplies(form({ capNet }), language)).toEqual({})
    expect(buildShopSuppliesPayload('le-1', form({ capNet }), language).shopSuppliesCapNet).toBe(expected)
  })

  it.each([
    ['de', '1,500.00'],
    ['de', '1,2,3'],
    ['en', '1.500'],
    ['en', '1.200,50'],
    ['en', '1,50'],
  ])('rejects the %s cap %j instead of misreading it', (language, capNet) => {
    expect(validateShopSupplies(form({ capNet }), language).capNet).toBe('range')
  })

  it.each([
    ['de', '1.500,00', '3,5'],
    ['en', '1,500.00', '3.5'],
  ])('shows stored values in the %s format', (language, capNet, percent) => {
    const entity = {
      shop_supplies_enabled: true,
      shop_supplies_percent: '3.50',
      shop_supplies_base: 'BOTH',
      shop_supplies_cap_net: '1500.00',
      shop_supplies_revenue_group: null,
    } as LegalEntityRecord
    expect(toShopSuppliesForm(entity, language)).toMatchObject({ capNet, percent })
    expect(toShopSuppliesForm({ ...entity, shop_supplies_cap_net: null }, language).capNet).toBe('')
  })
})
