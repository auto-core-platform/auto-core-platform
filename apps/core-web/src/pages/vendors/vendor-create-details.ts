import { normalizeApiError } from '@/api/api-error'
import { getErrorCode } from '@/lib/error-utils'
import { addressFieldForErrorCode, toAddressPayload } from './vendor-address'
import { toBankPayload, validateVendorBank } from './vendor-bank'
import { isVendorEmailRefused } from './vendor-email-field'
import { parsePaymentTerms, type PaymentTermsError } from './vendor-payment-terms'

/** The optional entries of the create dialog besides name, email, account number and brands (AUT-3710). */
export const EMPTY_DETAILS = {
  street: '',
  zip: '',
  city: '',
  country: '',
  phone: '',
  vatId: '',
  iban: '',
  ownCustomerNumber: '',
  netDays: '',
  skontoDays: '',
  skontoPercent: '',
}

export type VendorDetailsDraft = typeof EMPTY_DETAILS
export type VendorDetailsField = keyof VendorDetailsDraft
export type VendorCreateField = VendorDetailsField | 'email' | 'accountNumber'

/** Request fields of `POST /vendors`; only filled entries are present. */
export type VendorCreateDetails = Partial<{
  addressStreet: string
  addressZip: string
  addressCity: string
  addressCountry: string
  vatId: string
  phone: string
  iban: string
  ownCustomerNumber: string
  paymentTermDays: number
  skontoDays: number
  skontoPercent: number
}>

export type VendorCreateErrorKey =
  | `vendors.detail.paymentTerms.errors.${PaymentTermsError}`
  | 'errors:codes.VENDOR_IBAN_INVALID'
  | 'errors:codes.VENDOR_COUNTRY_INVALID'
  | 'errors:codes.VENDOR_VAT_ID_INVALID'
  | 'vendors.dialog.errors.phoneInvalid'
  | 'vendors.detail.emailInvalid'

export type VendorCreateErrors = Partial<Record<VendorCreateField, VendorCreateErrorKey>>

/** The checks the browser can do before sending; VAT ID and phone are judged by the server. */
export function validateDetails(draft: VendorDetailsDraft): VendorCreateErrors {
  const errors: VendorCreateErrors = {}
  const country = draft.country.trim()
  if (country && !/^[a-z]{2}$/i.test(country)) errors.country = 'errors:codes.VENDOR_COUNTRY_INVALID'
  if (validateVendorBank({ iban: draft.iban, bic: '' }).iban) errors.iban = 'errors:codes.VENDOR_IBAN_INVALID'
  const terms = parsePaymentTerms(draft)
  if (!terms.ok) errors[terms.field] = `vendors.detail.paymentTerms.errors.${terms.error}`
  return errors
}

const filled = <T extends object>(values: T) =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== '' && value !== null)) as Partial<T>

/** For a draft that passed `validateDetails`. */
export function toCreateDetails(draft: VendorDetailsDraft): VendorCreateDetails {
  const terms = parsePaymentTerms(draft)
  return filled({
    ...toAddressPayload(draft),
    phone: draft.phone.trim(),
    ownCustomerNumber: draft.ownCustomerNumber.trim(),
    iban: toBankPayload({ iban: draft.iban, bic: '' }).iban,
    ...(terms.ok ? terms.value : {}),
  }) as VendorCreateDetails
}

/** The entries of a refused create, to edit them again. */
export function toDetailsDraft(details: VendorCreateDetails = {}): VendorDetailsDraft {
  const text = (value: string | number | undefined) => (value === undefined ? '' : String(value))
  return {
    street: text(details.addressStreet),
    zip: text(details.addressZip),
    city: text(details.addressCity),
    country: text(details.addressCountry),
    phone: text(details.phone),
    vatId: text(details.vatId),
    iban: text(details.iban),
    ownCustomerNumber: text(details.ownCustomerNumber),
    netDays: text(details.paymentTermDays),
    skontoDays: text(details.skontoDays),
    skontoPercent: text(details.skontoPercent),
  }
}

/** The field a refused create belongs to, if the server names one. */
export function createErrorsFromRefusal(error: unknown): VendorCreateErrors {
  const code = getErrorCode(error)
  const addressField = addressFieldForErrorCode(code)
  if (addressField === 'vatId') return { vatId: 'errors:codes.VENDOR_VAT_ID_INVALID' }
  if (addressField === 'country') return { country: 'errors:codes.VENDOR_COUNTRY_INVALID' }
  if (isVendorEmailRefused(error)) return { email: 'vendors.detail.emailInvalid' }
  const fields = (normalizeApiError(error)?.violations ?? []).map((violation) => violation.field)
  if (fields.includes('iban')) return { iban: 'errors:codes.VENDOR_IBAN_INVALID' }
  if (fields.includes('phone')) return { phone: 'vendors.dialog.errors.phoneInvalid' }
  if (fields.includes('paymentTermDays')) return { netDays: 'vendors.detail.paymentTerms.errors.number' }
  if (fields.includes('skontoDays')) return { skontoDays: 'vendors.detail.paymentTerms.errors.number' }
  if (fields.includes('skontoPercent')) return { skontoPercent: 'vendors.detail.paymentTerms.errors.percent' }
  return {}
}
