import { getErrorBody, getErrorCode } from '@/lib/error-utils'

/** Stable server field keys of an incomplete customer identity, mapped to their `customers` label key. */
const MISSING_FIELD_LABEL_KEY = {
  company_name: 'customers:dialog.companyName',
  first_name: 'customers:dialog.firstName',
  last_name: 'customers:dialog.lastName',
  address_street: 'customers:dialog.street',
  address_zip: 'customers:dialog.zip',
  address_city: 'customers:dialog.city',
  address_country: 'customers:dialog.country',
} as const

export type MissingCustomerField = keyof typeof MISSING_FIELD_LABEL_KEY
type MissingFieldLabelKey = (typeof MISSING_FIELD_LABEL_KEY)[MissingCustomerField]

const CUSTOMER_INCOMPLETE_CODES = new Set(['CUSTOMER_IDENTITY_INCOMPLETE', 'ESTIMATE_CUSTOMER_INCOMPLETE'])

const isKnownField = (key: unknown): key is MissingCustomerField =>
  typeof key === 'string' && key in MISSING_FIELD_LABEL_KEY

/** The known missing customer fields of a 422 customer-incomplete answer; empty for any other error. */
export function getMissingCustomerFields(error: unknown): MissingCustomerField[] {
  const code = getErrorCode(error)
  if (!code || !CUSTOMER_INCOMPLETE_CODES.has(code)) return []
  const raw = getErrorBody(error)?.missingFields
  return Array.isArray(raw) ? raw.filter(isKnownField) : []
}

/** Localized names only, never the raw key (`Straße, PLZ, Ort`). */
export function missingCustomerFieldLabels(
  fields: readonly MissingCustomerField[],
  t: (key: MissingFieldLabelKey) => string,
): string {
  return fields.map((field) => t(MISSING_FIELD_LABEL_KEY[field])).join(', ')
}

export const isAddressField = (field: MissingCustomerField) => field.startsWith('address_')
