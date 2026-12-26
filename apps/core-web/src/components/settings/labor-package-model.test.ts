import { describe, expect, it } from 'vitest'

import {
  buildPackageVersionPayload,
  emptyPackageItem,
  emptyPackageVersion,
  packageItemsTotal,
  packagePrice,
  packageUnknownPriceCount,
  validatePackageVersion,
} from './labor-package-model'

const base = () => ({ ...emptyPackageVersion('2026-12-05'), fixedPriceNet: '120,50' })

describe('labor package version form', () => {
  it('accepts a valid form and builds a decimal-comma safe payload', () => {
    const form = { ...base(), items: [{ ...emptyPackageItem('LABOR'), ref: 'OIL', quantity: '0,5' }] }
    expect(validatePackageVersion(form)).toEqual([])
    const payload = buildPackageVersionPayload(form)
    expect(payload.fixedPriceNet).toBe(120.5)
    expect(payload.items[0]).toMatchObject({ type: 'LABOR', laborOperationCode: 'OIL', quantity: 0.5 })
  })

  it('rejects inverted validity, empty items, bad quantity and labor or part without reference', () => {
    expect(validatePackageVersion({ ...base(), validTo: '2026-01-01' })).toContain('range')
    expect(validatePackageVersion({ ...base(), items: [] })).toContain('items')
    expect(validatePackageVersion({ ...base(), items: [{ ...emptyPackageItem(), quantity: '0' }] })).toContain('quantity')
    expect(validatePackageVersion({ ...base(), items: [emptyPackageItem('PART')] })).toContain('ref')
    expect(validatePackageVersion({ ...base(), items: [emptyPackageItem('LABOR')] })).toContain('ref')
  })

  it('sends null for an empty fixed price so lines price the package', () => {
    expect(buildPackageVersionPayload({ ...base(), fixedPriceNet: '' }).fixedPriceNet).toBeNull()
  })
})

describe('package price preview', () => {
  const priced = (items: Array<Partial<ReturnType<typeof emptyPackageItem>>>, fixedPriceNet = '') => ({
    ...emptyPackageVersion('2026-01-01'),
    fixedPriceNet,
    items: items.map((item) => ({ ...emptyPackageItem(), ...item })),
  })

  it('sums quantity × unit price and ignores text and unpriced items', () => {
    const f = priced([
      { quantity: '2', unitPrice: '95,50' },
      { type: 'TEXT', description: 'Hinweis' },
      { quantity: '1', unitPrice: '' },
    ])
    expect(packageItemsTotal(f)).toBeCloseTo(191)
    expect(packagePrice(f)).toBeCloseTo(191)
  })

  it('prefers a valid fixed price and is 0 for an empty package', () => {
    expect(packagePrice(priced([{ quantity: '2', unitPrice: '10' }], '99'))).toBe(99)
    expect(packagePrice(priced([{ quantity: '2', unitPrice: '10' }], 'abc'))).toBe(20)
    expect(packagePrice(priced([]))).toBe(0)
  })

  it('counts a fixed-price operation once unless the item has its own price (AUT-4352)', () => {
    const fixed = { quantity: '1,5', masterPrice: '49', masterPriceIsFixed: true }
    expect(packageItemsTotal(priced([fixed]))).toBe(49)
    expect(packageItemsTotal(priced([{ ...fixed, unitPrice: '10' }]))).toBe(15)
  })

  it('falls back to the picked master price and flags unknown ones', () => {
    const f = priced([
      { quantity: '2', masterPrice: '95' },
      { quantity: '1', unitPrice: '10', masterPrice: '95' },
      { quantity: '1' },
    ])
    expect(packageItemsTotal(f)).toBe(200)
    expect(packageUnknownPriceCount(f)).toBe(1)
    expect(packageUnknownPriceCount(priced([{ type: 'TEXT', description: 'x' }]))).toBe(0)
  })
})
