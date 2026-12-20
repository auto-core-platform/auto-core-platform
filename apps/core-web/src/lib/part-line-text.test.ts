import { describe, expect, it } from 'vitest'
import { partBrandDescription, stripLeadingNoBrand } from './part-line-text'

describe('partBrandDescription', () => {
  it.each([
    ['ZF', 'Bremsbelag', 'ZF · Bremsbelag'],
    [null, 'Bremsbelag', 'Bremsbelag'],
    ['', 'Bremsbelag', 'Bremsbelag'],
  ])('brand %j gives %j', (brand, description, expected) => {
    expect(partBrandDescription(brand, description)).toBe(expected)
  })
})

describe('stripLeadingNoBrand', () => {
  it.each([
    ['N/A · Bremsbelag', 'Bremsbelag'],
    ['Bremsbelag N/A · vorn', 'Bremsbelag N/A · vorn'],
    ['ZF · Bremsbelag', 'ZF · Bremsbelag'],
  ])('%j shows as %j', (stored, shown) => {
    expect(stripLeadingNoBrand(stored)).toBe(shown)
  })
})
