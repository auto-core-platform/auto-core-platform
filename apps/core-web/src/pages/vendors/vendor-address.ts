import type { Vendor } from '@/api/types'

export type VendorAddressDraft = {
  street: string
  zip: string
  city: string
  country: string
  vatId: string
}

export type VendorAddressField = keyof VendorAddressDraft

export type VendorAddressPayload = {
  addressStreet: string
  addressZip: string
  addressCity: string
  addressCountry: string
  vatId: string
}

export function toAddressDraft(vendor: Vendor): VendorAddressDraft {
  return {
    street: vendor.address_street ?? '',
    zip: vendor.address_zip ?? '',
    city: vendor.address_city ?? '',
    country: vendor.address_country ?? '',
    vatId: vendor.vat_id ?? '',
  }
}

/** A blank field is sent as an empty string, which clears the stored value. */
export function toAddressPayload(draft: VendorAddressDraft): VendorAddressPayload {
  return {
    addressStreet: draft.street.trim(),
    addressZip: draft.zip.trim(),
    addressCity: draft.city.trim(),
    addressCountry: draft.country.trim().toUpperCase(),
    vatId: draft.vatId.replace(/\s+/g, '').toUpperCase(),
  }
}

/** Request field of the payload to the draft field it comes from. */
export const ADDRESS_FIELD_BY_PAYLOAD_KEY: Record<keyof VendorAddressPayload, VendorAddressField> = {
  addressStreet: 'street',
  addressZip: 'zip',
  addressCity: 'city',
  addressCountry: 'country',
  vatId: 'vatId',
}

const FIELD_BY_ERROR_CODE: Record<string, VendorAddressField> = {
  VENDOR_VAT_ID_INVALID: 'vatId',
  VENDOR_COUNTRY_INVALID: 'country',
}

/** The form field a server error code belongs to, if any. */
export function addressFieldForErrorCode(code: string | undefined): VendorAddressField | null {
  return (code && FIELD_BY_ERROR_CODE[code]) || null
}
