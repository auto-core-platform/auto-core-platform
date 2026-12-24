import type { TFunction } from 'i18next'
import { normalizeApiError } from '@/api/api-error'
import { formatCountryName } from './customer-country'

const ZIP_FORMAT_COUNTRIES: ReadonlySet<string> = new Set(['AT', 'DE'])
const formatKey = (code: string) => (code === 'AT' ? 'detail.addressBlock.format.AT' : 'detail.addressBlock.format.DE')

type AddressErrorContext = {
  /** Country the refused ZIP was checked against; null for an inline country edit, whose typed value the error does not carry. */
  country: string | null
  /** Checked when no country is stored, as on the API. */
  companyCountry: string
  zip: string
  language: string
}

const hasIssue = (error: unknown, field: string, code: string) =>
  normalizeApiError(error)?.violations.some((issue) => issue.field === field && issue.code === code) ?? false

/** AUT-2828: the reason a refused ZIP or country names at its field (ZIP and country check each other), or null for any other error. */
export function describeAddressFieldError(
  error: unknown,
  field: 'address_zip' | 'address_country',
  t: TFunction<'customers'>,
  context: AddressErrorContext,
): string | null {
  if (field === 'address_country' && context.country === null) {
    return hasIssue(error, 'address_country', 'invalid_zip_for_country') ? t('detail.addressBlock.countryMismatchInline', { zip: context.zip }) : null
  }
  const code = ((context.country ?? '').trim() || context.companyCountry).toUpperCase()
  if (!ZIP_FORMAT_COUNTRIES.has(code)) return null
  const format = t(formatKey(code))
  const country = formatCountryName(code, context.language)
  if (field === 'address_zip' && hasIssue(error, 'address_zip', 'invalid_zip')) {
    return t('detail.addressBlock.zipMismatch', { country, format })
  }
  if (field === 'address_country' && hasIssue(error, 'address_country', 'invalid_zip_for_country')) {
    return t('detail.addressBlock.countryMismatch', { zip: context.zip, country, format })
  }
  return null
}
