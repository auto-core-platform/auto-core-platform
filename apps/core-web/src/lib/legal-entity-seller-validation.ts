/** Mirrors apps/core-api/src/site/legal-entity-seller.validation.ts and the country packs. */

export type SellerValidatedField = 'iban' | 'bic' | 'email' | 'vatId' | 'taxNumber'

export type SellerFieldErrorCode =
  | 'LEGAL_ENTITY_IBAN_INVALID'
  | 'LEGAL_ENTITY_BIC_INVALID'
  | 'LEGAL_ENTITY_EMAIL_INVALID'
  | 'LEGAL_ENTITY_VAT_ID_INVALID'
  | 'LEGAL_ENTITY_TAX_NUMBER_INVALID'
  | 'LEGAL_ENTITY_IBAN_IN_USE'

export type SellerFieldErrors = Partial<Record<SellerValidatedField, SellerFieldErrorCode>>

type SellerCountry = 'AT' | 'DE'

const IBAN_LENGTH_BY_COUNTRY: Record<string, number> = { AT: 20, DE: 22 }

const ERROR_CODE_BY_FIELD: Record<SellerValidatedField, SellerFieldErrorCode> = {
  iban: 'LEGAL_ENTITY_IBAN_INVALID',
  bic: 'LEGAL_ENTITY_BIC_INVALID',
  email: 'LEGAL_ENTITY_EMAIL_INVALID',
  vatId: 'LEGAL_ENTITY_VAT_ID_INVALID',
  taxNumber: 'LEGAL_ENTITY_TAX_NUMBER_INVALID',
}

export const SELLER_VALIDATED_FIELDS = Object.keys(ERROR_CODE_BY_FIELD) as SellerValidatedField[]

export function isValidIban(value: string): boolean {
  const normalized = value.replace(/\s+/g, '').toUpperCase()
  if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/.test(normalized)) return false
  const expectedLength = IBAN_LENGTH_BY_COUNTRY[normalized.slice(0, 2)]
  if (expectedLength !== undefined && normalized.length !== expectedLength) return false

  const rearranged = normalized.slice(4) + normalized.slice(0, 4)
  const numeric = rearranged.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55))
  let remainder = 0
  for (const digit of numeric) {
    remainder = (remainder * 10 + Number.parseInt(digit, 10)) % 97
  }
  return remainder === 1
}

export function isValidBic(value: string): boolean {
  return /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(value.replace(/\s+/g, '').toUpperCase())
}

export function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
}

function isValidVatId(country: SellerCountry, value: string): boolean {
  const pattern = country === 'AT' ? /^ATU[0-9]{8}$/ : /^DE[0-9]{9}$/
  return pattern.test(value.replace(/\s+/g, '').toUpperCase())
}

function isValidTaxNumber(country: SellerCountry, value: string): boolean {
  return country === 'AT'
    ? /^[0-9]{2}\/?[0-9]{3}\/?[0-9]{4}$/.test(value.replace(/\s+/g, ''))
    : /^[0-9]{9,13}$/.test(value.replace(/[\s/]+/g, ''))
}

function isFieldValid(field: SellerValidatedField, value: string, country: SellerCountry): boolean {
  switch (field) {
    case 'iban':
      return isValidIban(value)
    case 'bic':
      return isValidBic(value)
    case 'email':
      return isValidEmail(value.toLowerCase())
    case 'vatId':
      return isValidVatId(country, value)
    case 'taxNumber':
      return isValidTaxNumber(country, value)
  }
}

/** Empty values are valid (the field is optional); every other value is checked with the backend rules. */
export function validateSellerFields(
  values: Record<SellerValidatedField, string>,
  country: SellerCountry,
): SellerFieldErrors {
  const errors: SellerFieldErrors = {}
  for (const field of SELLER_VALIDATED_FIELDS) {
    const value = values[field].trim()
    if (value !== '' && !isFieldValid(field, value, country)) {
      errors[field] = ERROR_CODE_BY_FIELD[field]
    }
  }
  return errors
}

/** Maps backend `field_issues` (camelCase DTO field names) to field errors; unknown fields are ignored. */
export function sellerFieldErrorsFromIssues(
  issues: ReadonlyArray<{ field: string; code?: string }>,
): SellerFieldErrors {
  const errors: SellerFieldErrors = {}
  for (const issue of issues) {
    if ((SELLER_VALIDATED_FIELDS as string[]).includes(issue.field)) {
      const field = issue.field as SellerValidatedField
      // AUT-2922: the IBAN belongs to another legal entity of the tenant.
      errors[field] =
        field === 'iban' && issue.code === 'LEGAL_ENTITY_IBAN_IN_USE'
          ? 'LEGAL_ENTITY_IBAN_IN_USE'
          : ERROR_CODE_BY_FIELD[field]
    }
  }
  return errors
}
