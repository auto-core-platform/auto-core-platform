import { BadRequestException } from '@nestjs/common';
import { CUSTOMER_VALIDATION_FAILED } from './dto/customer-validation-codes.js';
import {
  assertCustomerVatIdFormat,
  DEFAULT_CUSTOMER_COUNTRY,
} from './customer-vat-id.validation.js';

const REGION_NAMES = new Intl.DisplayNames(['en'], {
  type: 'region',
  fallback: 'none',
});

/** Region data also names groupings and reserved codes that are no country. */
const NOT_A_COUNTRY: ReadonlySet<string> = new Set([
  'ZZ',
  'EU',
  'EZ',
  'UN',
  'QO',
  'XA',
  'XB',
  'XK',
  'AC',
  'CP',
  'DG',
  'EA',
  'IC',
  'TA',
]);

/** Every assigned ISO 3166-1 alpha-2 code (the runtime's region data), so "XX" or "ZZ" is refused. */
export const ISO_COUNTRY_CODES: readonly string[] = (() => {
  const codes: string[] = [];
  for (let a = 65; a <= 90; a += 1) {
    for (let b = 65; b <= 90; b += 1) {
      const code = String.fromCharCode(a, b);
      if (REGION_NAMES.of(code) !== undefined && !NOT_A_COUNTRY.has(code)) {
        codes.push(code);
      }
    }
  }
  return codes;
})();

/** Countries with a known postal-code format; any other (ISO-valid) country accepts any single-line ZIP. */
const ZIP_PATTERN_BY_COUNTRY: Readonly<Record<string, RegExp>> = {
  AT: /^\d{4}$/,
  DE: /^\d{5}$/,
};

/** AUT-2672: the ZIP must fit the (merged) country; a blank ZIP clears the field and is not checked. */
export function assertCustomerZipForCountry(
  country: string | null | undefined,
  zip: string | null | undefined,
  countryChanged = false,
): void {
  const trimmed = zip?.trim();
  if (!trimmed) return;
  const pattern =
    ZIP_PATTERN_BY_COUNTRY[
      (country?.trim() || DEFAULT_CUSTOMER_COUNTRY).toUpperCase()
    ];
  if (!pattern || pattern.test(trimmed)) return;
  throw new BadRequestException({
    code: CUSTOMER_VALIDATION_FAILED,
    message: 'Validation failed',
    field_issues: [
      { field: 'address_zip', code: 'invalid_zip' },
      ...(countryChanged
        ? [{ field: 'address_country', code: 'invalid_zip_for_country' }]
        : []),
    ],
  });
}

type StoredAddress = {
  type: string;
  address_country: string | null;
  address_zip: string | null;
  vat_id: string | null;
};

type AddressChange = {
  type?: string;
  address_country?: string;
  address_zip?: string | null;
  vat_id?: string | null;
};

/** The country, ZIP and UID rules of an edit, applied to the merged result; a company turned private drops its UID, so that is not checked. */
export function assertCustomerAddressOnUpdate(
  existing: StoredAddress,
  change: AddressChange,
): void {
  const country = change.address_country ?? existing.address_country;
  const turnsPrivate = change.type === 'PRIVATE' && existing.type === 'COMPANY';
  if (
    !turnsPrivate &&
    (change.vat_id !== undefined || change.address_country !== undefined)
  ) {
    assertCustomerVatIdFormat(
      country,
      change.vat_id !== undefined ? change.vat_id : existing.vat_id,
    );
  }
  if (
    change.address_zip !== undefined ||
    change.address_country !== undefined
  ) {
    assertCustomerZipForCountry(
      country,
      change.address_zip !== undefined
        ? change.address_zip
        : existing.address_zip,
      change.address_country !== undefined,
    );
  }
}
