import { describe, expect, it } from 'vitest'
import { isVendorEmailRefused } from './vendor-email-field'

const refused = (status: number, fields: string[]) => ({
  status,
  data: {
    code: 'VALIDATION_FAILED',
    message: 'Validation failed',
    field_issues: fields.map((field) => ({ field, code: 'invalid_email' })),
  },
})

describe('isVendorEmailRefused (AUT-2477)', () => {
  it('is true when field_issues name the vendor e-mail', () => {
    expect(isVendorEmailRefused(refused(400, ['email']))).toBe(true)
  })

  it('is false for a contact e-mail, another status or no body', () => {
    expect(isVendorEmailRefused(refused(400, ['contacts.0.email']))).toBe(false)
    expect(isVendorEmailRefused(refused(409, ['email']))).toBe(false)
    expect(isVendorEmailRefused(new Error('offline'))).toBe(false)
  })
})
