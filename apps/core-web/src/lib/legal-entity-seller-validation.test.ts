import { describe, expect, it } from 'vitest'
import {
  sellerFieldErrorsFromIssues,
  validateSellerFields,
  type SellerValidatedField,
} from './legal-entity-seller-validation'

const empty: Record<SellerValidatedField, string> = {
  iban: '',
  bic: '',
  email: '',
  vatId: '',
  taxNumber: '',
}

describe('validateSellerFields', () => {
  it('accepts empty and valid values', () => {
    expect(validateSellerFields(empty, 'AT')).toEqual({})
    expect(
      validateSellerFields(
        {
          iban: 'AT61 1904 3002 3457 3201',
          bic: 'bkauatww',
          email: 'Info@Example.AT',
          vatId: ' atu 12345678 ',
          taxNumber: '12/345/6789',
        },
        'AT',
      ),
    ).toEqual({})
  })

  it('flags the IBAN with a wrong check digit and the short UID, both at once', () => {
    expect(
      validateSellerFields({ ...empty, iban: 'AT61 1904 3002 3457 3200', vatId: 'ATU1234' }, 'AT'),
    ).toEqual({
      iban: 'LEGAL_ENTITY_IBAN_INVALID',
      vatId: 'LEGAL_ENTITY_VAT_ID_INVALID',
    })
  })

  it('uses the country rules for DE', () => {
    expect(validateSellerFields({ ...empty, vatId: 'DE123456789' }, 'DE')).toEqual({})
    expect(validateSellerFields({ ...empty, vatId: 'ATU12345678' }, 'DE')).toEqual({
      vatId: 'LEGAL_ENTITY_VAT_ID_INVALID',
    })
    expect(validateSellerFields({ ...empty, taxNumber: '12345' }, 'DE')).toEqual({
      taxNumber: 'LEGAL_ENTITY_TAX_NUMBER_INVALID',
    })
  })

  it('flags bic and email', () => {
    expect(validateSellerFields({ ...empty, bic: '123', email: 'no-mail' }, 'AT')).toEqual({
      bic: 'LEGAL_ENTITY_BIC_INVALID',
      email: 'LEGAL_ENTITY_EMAIL_INVALID',
    })
  })
})

describe('sellerFieldErrorsFromIssues', () => {
  it('maps known fields and ignores unknown ones', () => {
    expect(
      sellerFieldErrorsFromIssues([{ field: 'iban' }, { field: 'vatId' }, { field: 'other' }]),
    ).toEqual({
      iban: 'LEGAL_ENTITY_IBAN_INVALID',
      vatId: 'LEGAL_ENTITY_VAT_ID_INVALID',
    })
  })

  it('reports an IBAN of another legal entity as its own error (AUT-2922)', () => {
    expect(
      sellerFieldErrorsFromIssues([{ field: 'iban', code: 'LEGAL_ENTITY_IBAN_IN_USE' }]),
    ).toEqual({ iban: 'LEGAL_ENTITY_IBAN_IN_USE' })
  })
})
