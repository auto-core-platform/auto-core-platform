import { describe, expect, it } from 'vitest'
import { isValidCustomerEmail, isValidCustomerPhone, isValidCustomerVatId } from './customer-field-rules'

describe('customer field rules (AUT-2469)', () => {
  it.each([['', true], ['a@b.at', true], ['kein-email', false], ['a@b', false], ['a b@c.at', false]])('email %j -> %s', (value, ok) => {
    expect(isValidCustomerEmail(value)).toBe(ok)
  })
  it.each([
    ['', true], ['+43 660 1234567', true], ['(01) 234/567-8', true], ['0660 123456', true],
    ['abc', false], ['123', false], ['12345', false], ['123+456789', false], ['+43 abc 123456', false],
  ])('phone %j -> %s', (value, ok) => {
    expect(isValidCustomerPhone(value)).toBe(ok)
  })
  it.each([['', true], ['ATU12345678', true], ['ATU 1234 5678', true], ['123', false], ['xyz!', false]])('vat id %j -> %s', (value, ok) => {
    expect(isValidCustomerVatId(value)).toBe(ok)
  })
})
