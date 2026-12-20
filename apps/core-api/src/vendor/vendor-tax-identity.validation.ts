import { BadRequestException } from '@nestjs/common';
import { findCountryPack } from '../common/country-pack/country-pack.registry.js';

export const VENDOR_VAT_ID_INVALID_CODE = 'VENDOR_VAT_ID_INVALID';
export const VENDOR_COUNTRY_INVALID_CODE = 'VENDOR_COUNTRY_INVALID';

const COUNTRY_PATTERN = /^[A-Z]{2}$/;
/** VAT ID prefixes of the EU member states (Greece is EL) and Northern Ireland (XI). */
export const EU_VAT_ID_PREFIXES: ReadonlySet<string> = new Set([
  'AT',
  'BE',
  'BG',
  'CY',
  'CZ',
  'DE',
  'DK',
  'EE',
  'EL',
  'ES',
  'FI',
  'FR',
  'HR',
  'HU',
  'IE',
  'IT',
  'LT',
  'LU',
  'LV',
  'MT',
  'NL',
  'PL',
  'PT',
  'RO',
  'SE',
  'SI',
  'SK',
  'XI',
]);

const VAT_ID_PATTERN = /^[A-Z]{2}[A-Z0-9]{2,12}$/;

/** Blank means "not set". Otherwise trimmed. */
export function normalizeVendorText(
  value: string | null | undefined,
): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export function normalizeVendorCountry(
  value: string | null | undefined,
): string | null {
  return normalizeVendorText(value)?.toUpperCase() ?? null;
}

/** Stored without spaces or separators, upper case ("ATU 1234 5678" -> "ATU12345678"). */
export function normalizeVendorVatId(
  value: string | null | undefined,
): string | null {
  const compact = value?.replace(/[\s.\-/]+/g, '').toUpperCase();
  return compact ? compact : null;
}

/** The VAT ID prefix of Greece is EL, not the ISO code GR. */
function vatPrefixFor(country: string): string {
  return country === 'GR' ? 'EL' : country;
}

/** Country must be ISO alpha-2. The VAT ID needs its country prefix, checked in detail for AT and DE. */
export function assertVendorTaxIdentity(
  country: string | null,
  vatId: string | null,
  /** False for the stored value, sent unchanged or not at all: old non-EU IDs stay editable (AUT-2574). */
  requireEuPrefix = true,
): void {
  if (country && !COUNTRY_PATTERN.test(country)) {
    throw new BadRequestException({
      code: VENDOR_COUNTRY_INVALID_CODE,
      message: 'address_country must be an ISO 3166-1 alpha-2 code',
      field: 'addressCountry',
    });
  }
  if (!vatId) {
    return;
  }
  const pack = findCountryPack(vatId.slice(0, 2));
  const formatOk = pack
    ? pack.validateVatId(vatId)
    : (!requireEuPrefix || EU_VAT_ID_PREFIXES.has(vatId.slice(0, 2))) &&
      VAT_ID_PATTERN.test(vatId);
  const prefixOk = !country || vatId.startsWith(vatPrefixFor(country));
  if (!formatOk || !prefixOk) {
    throw new BadRequestException({
      code: VENDOR_VAT_ID_INVALID_CODE,
      message: 'vat_id is not valid for the vendor country',
      field: 'vatId',
    });
  }
}

/** Checks the identity an update leaves behind: sent fields win, the rest comes from the stored vendor. */
export function assertVendorTaxIdentityAfterUpdate(
  existing: { address_country: string | null; vat_id: string | null },
  sent: { address_country?: string | null; vat_id?: string | null },
): void {
  assertVendorTaxIdentity(
    sent.address_country === undefined
      ? existing.address_country
      : sent.address_country,
    sent.vat_id === undefined ? existing.vat_id : sent.vat_id,
    sent.vat_id !== undefined &&
      sent.vat_id !== normalizeVendorVatId(existing.vat_id),
  );
}
