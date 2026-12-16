import { describe, expect, it, vi } from 'vitest'
import { buildCustomerPayload, markRefusedFields } from './customer-submit'

describe('buildCustomerPayload', () => {
  it('does not send read-only legacy numbers back when editing a customer', () => {
    const formData = {
      first_name: 'Mira',
      last_name: 'Example',
      email: ' mira@example.test ',
      legacy_ids: [{ source_system: 'legacy_system:company_a', external_id: '00123' }],
    }

    const payload = buildCustomerPayload(formData)

    expect(payload).not.toHaveProperty('legacy_ids')
    expect(payload).toMatchObject({ first_name: 'Mira', email: 'mira@example.test' })
  })

  it('clears the personal salutation fields when the customer is a company', () => {
    const payload = buildCustomerPayload({
      type: 'COMPANY',
      first_name: 'Max',
      last_name: 'Muster',
      salutation: 'MR',
      title: 'Dr.',
      title_suffix: 'BSc',
      letter_salutation: 'Lieber Max',
    })

    expect(payload).toMatchObject({ salutation: null, title: null, title_suffix: null, letter_salutation: null })
  })
})

describe('markRefusedFields by code (AUT-2369)', () => {
  const t = ((key: string) => key) as never
  const names = ['email', 'vat_id', 'first_name']

  it('marks the UID field for CUSTOMER_VAT_ID_INVALID with the code text', () => {
    const setError = vi.fn()
    const error = Object.assign(new Error('bad'), { status: 400, data: { code: 'CUSTOMER_VAT_ID_INVALID', field: 'vat_id' } })
    expect(markRefusedFields(error, names, setError, t)).toBe(1)
    expect(setError).toHaveBeenCalledWith('vat_id', expect.objectContaining({ type: 'server', message: expect.stringContaining('UID') }))
  })

  it('names the existing customer at the e-mail field for CUSTOMER_EMAIL_TAKEN', () => {
    const setError = vi.fn()
    const error = Object.assign(new Error('conflict'), {
      status: 409,
      data: { code: 'CUSTOMER_EMAIL_TAKEN', existingCustomerId: 'c-1', existingCustomerName: 'Max Mustermann' },
    })
    expect(markRefusedFields(error, names, setError, t)).toBe(1)
    expect(setError).toHaveBeenCalledWith('email', expect.objectContaining({ message: expect.stringContaining('Max Mustermann') }))
  })

  it('AUT-2477: marks the fields named in field_issues of VALIDATION_FAILED', () => {
    const setError = vi.fn()
    const error = Object.assign(new Error('bad'), {
      status: 400,
      data: {
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        field_issues: [
          { field: 'email', code: 'invalid_email' },
          { field: 'phone', code: 'invalid_format' },
          { field: 'foo', code: 'unknown_property' },
        ],
      },
    })
    expect(markRefusedFields(error, [...names, 'phone'], setError, t)).toBe(2)
    expect(setError).toHaveBeenCalledWith('email', expect.objectContaining({ message: 'dialog.errors.email' }))
    expect(setError).toHaveBeenCalledWith('phone', expect.objectContaining({ message: 'dialog.errors.invalid' }))
  })
})
