import { BadRequestException } from '@nestjs/common';
import { findCountryPack } from '../common/country-pack/country-pack.registry.js';
import { normalizeUppercaseOptionalString } from '../site/legal-entity-seller.validation.js';

export const CUSTOMER_VAT_ID_INVALID_CODE = 'CUSTOMER_VAT_ID_INVALID';

/** Customer.address_country DB default; a customer without a country is an AT customer. */
export const DEFAULT_CUSTOMER_COUNTRY = 'AT';

export function normalizeCustomerVatId(
  value: string | undefined | null,
): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  return normalizeUppercaseOptionalString(value.replace(/\s+/g, ''));
}

function normalizeCountryIso(
  addressCountry: string | null | undefined,
): string | null {
  const trimmed = addressCountry?.trim().toUpperCase();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

export function assertCustomerVatIdFormat(
  addressCountry: string | null | undefined,
  vatId: string | null | undefined,
): void {
  const normalizedVatId = normalizeCustomerVatId(vatId);
  if (!normalizedVatId) {
    return;
  }

  const pack = findCountryPack(
    normalizeCountryIso(addressCountry) ?? DEFAULT_CUSTOMER_COUNTRY,
  );
  if (pack && !pack.validateVatId(normalizedVatId)) {
    throw new BadRequestException({
      code: CUSTOMER_VAT_ID_INVALID_CODE,
      message: `vat_id is not a valid ${pack.countryIso} VAT identifier format`,
      field: 'vat_id',
    });
  }
}
