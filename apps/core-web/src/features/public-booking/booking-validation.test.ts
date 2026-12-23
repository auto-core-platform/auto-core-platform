import { describe, expect, it } from 'vitest'
import { formIssues, isValidCode } from './booking-validation'

const CONTACT = {
  name: 'Erika Muster',
  email: 'erika@example.com',
  plate: 'W-1',
  phone: '',
  vehicleLabel: '',
  message: '',
}

describe('formIssues', () => {
  it('reports every failing field at once, in form order', () => {
    const empty = { ...CONTACT, name: ' ', email: 'not-an-email', plate: '', phone: 'abc' }
    expect(formIssues(null, null, empty)).toEqual(['type', 'slot', 'name', 'email', 'plate', 'phone'])
  })

  it('accepts a complete form without the optional fields', () => {
    expect(formIssues('t', 's', CONTACT)).toEqual([])
  })

  it.each(['+43 1 234567', '0664/123-45 67', '(01) 234567', '  '])('accepts the phone number "%s"', (phone) => {
    expect(formIssues('t', 's', { ...CONTACT, phone })).toEqual([])
  })

  it.each(['abc', '12345', '0664.1234567', '+43 abc 123456'])('rejects the phone number "%s"', (phone) => {
    expect(formIssues('t', 's', { ...CONTACT, phone })).toEqual(['phone'])
  })
})

describe('isValidCode', () => {
  it('needs exactly six digits', () => {
    expect(isValidCode('123456')).toBe(true)
    expect(isValidCode('12345')).toBe(false)
    expect(isValidCode('12345a')).toBe(false)
  })
})
