import { describe, expect, it } from 'vitest'

import { customerPhoneNumbers, isSamePhone, type CustomerPhoneNumber } from './phone-digits'

describe('isSamePhone (AUT-4905)', () => {
  it.each([
    ['+43 664 123456', '0664/123456'],
    ['0043 664 123456', '43664123456'],
    ['+49 170 1234567', '0049 170 1234567'],
    [' Zentrale ', 'Zentrale'],
  ])('reads %s and %s as the same number', (a, b) => {
    expect(isSamePhone(a, b)).toBe(true)
  })

  it.each([
    ['0664 123456', '0664 123457'],
    ['0664 123456', null],
    ['', ''],
    [undefined, null],
  ])('keeps %s and %s apart', (a, b) => {
    expect(isSamePhone(a, b)).toBe(false)
  })
})

describe('customerPhoneNumbers (AUT-4905)', () => {
  const mobile: CustomerPhoneNumber = { phone: '0664 1000001', kind: 'MOBILE', note: null }
  const work: CustomerPhoneNumber = { phone: '0316 555', kind: 'WORK', note: 'ab 17 Uhr' }

  it('keeps the order of the API', () => {
    expect(customerPhoneNumbers({ phone: mobile.phone, phone_numbers: [mobile, work] })).toEqual([mobile, work])
  })

  it('takes the preferred number when the list was not loaded or an inline edit is newer', () => {
    const plain = { phone: '0664 2000002', kind: null, note: null }
    expect(customerPhoneNumbers({ phone: plain.phone })).toEqual([plain])
    expect(customerPhoneNumbers({ phone: plain.phone, phone_numbers: [{ ...plain, phone: '0664 1' }] })).toEqual([plain])
  })

  it('is empty without a number', () => {
    expect(customerPhoneNumbers({ phone: null })).toEqual([])
    expect(customerPhoneNumbers({ phone: '', phone_numbers: [] })).toEqual([])
  })
})
