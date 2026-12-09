import { describe, expect, it } from 'vitest'
import { parseSearchAmount } from './invoice-list'

describe('parseSearchAmount', () => {
  it.each([
    ['1068', '1068.00'],
    ['1068.00', '1068.00'],
    ['1068,00', '1068.00'],
    ['1.068,00', '1068.00'],
    ['1.068', '1068.00'],
    ['12,5', '12.50'],
    ['W-12345AB', null],
    ['2026-0007', null],
    ['1.2.3', null],
  ])('WHEN the search is %s THEN the exact amount is %s', (search, amount) => {
    expect(parseSearchAmount(search)).toBe(amount)
  })
})
