import { describe, expect, it } from 'vitest'
import { parseQuantityText, quantityIssue } from './quantity-field'

describe('quantity-field', () => {
  it('reads comma and dot alike and refuses anything else', () => {
    expect(parseQuantityText('1,5')).toBe(1.5)
    expect(parseQuantityText(' 1.5 ')).toBe(1.5)
    expect(parseQuantityText('-3')).toBe(-3)
    expect(parseQuantityText('1,5,2')).toBeNull()
    expect(parseQuantityText('abc')).toBeNull()
  })

  it.each([
    ['', 'pcs', 'positive', 'required'],
    ['abc', 'pcs', 'positive', 'unreadable'],
    ['0', 'pcs', 'positive', 'minOne'],
    ['-3', 'pcs', 'positive', 'minOne'],
    ['0,5', 'pcs', 'positive', 'notWhole'],
    ['0', 'l', 'positive', 'notPositive'],
    ['-1', 'l', 'positive', 'notPositive'],
    ['1,2345', 'l', 'positive', 'tooManyDecimals'],
    ['-1', 'pcs', 'nonNegative', 'negative'],
    ['0', 'pcs', 'nonZero', 'zero'],
  ] as const)('%j (%s, %s) -> %s', (text, unit, rule, expected) => {
    expect(quantityIssue(text, { unit, rule })).toBe(expected)
  })

  it('accepts valid quantities', () => {
    expect(quantityIssue('3', { unit: 'pcs', rule: 'positive' })).toBeNull()
    expect(quantityIssue('1,5', { unit: 'l', rule: 'positive' })).toBeNull()
    expect(quantityIssue('0', { unit: 'pcs', rule: 'nonNegative' })).toBeNull()
    expect(quantityIssue('-2', { unit: 'pcs', rule: 'nonZero' })).toBeNull()
  })
})
