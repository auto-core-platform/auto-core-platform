import { describe, expect, it } from 'vitest'

import {
  buildPackageVersionPayload,
  emptyPackageItem,
  emptyPackageVersion,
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
