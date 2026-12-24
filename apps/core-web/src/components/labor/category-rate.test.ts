import { describe, expect, it } from 'vitest'

import { categoryRateToText, readCategoryRate } from './category-rate'

describe('category rate text', () => {
  it.each([
    ['1.200', 1200],
    ['1.200,50', 1200.5],
    ['95,50', 95.5],
    ['95.50', 95.5],
  ])('reads %s as %d', (text, rate) => {
    expect(readCategoryRate(text)).toBe(rate)
  })

  it.each(['abc', '1,200.50', '1.20,5', '-5', '12,345'])('rejects %s instead of guessing', (text) => {
    expect(readCategoryRate(text)).toBeUndefined()
  })

  it('treats an empty field as no rate', () => {
    expect(readCategoryRate('  ')).toBeNull()
  })

  it.each([1200, 1200.5, 95.5, 0, null])('round-trips the stored rate %s', (rate) => {
    expect(readCategoryRate(categoryRateToText(rate))).toBe(rate)
  })
})
