import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'
import { createHttpError } from '@/lib/error-utils'
import { describeAddressFieldError } from './customer-address-error'

const refused = createHttpError('Validation failed', 400, {
  code: 'CUSTOMER_VALIDATION_FAILED',
  field_issues: [{ field: 'address_zip', code: 'invalid_zip' }],
})
const t = ((key: string, values?: { format?: string }) =>
  values?.format ? `${key} ${values.format}` : key) as unknown as TFunction<'customers'>

describe('describeAddressFieldError without a stored country (AUT-4404)', () => {
  it.each([
    ['AT', 'detail.addressBlock.format.AT'],
    ['DE', 'detail.addressBlock.format.DE'],
  ])('names the ZIP format of the company country %s', (companyCountry, format) => {
    const message = describeAddressFieldError(refused, 'address_zip', t, { country: '', companyCountry, zip: '1', language: 'de' })
    expect(message).toContain(format)
  })
})
