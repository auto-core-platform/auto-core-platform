import { describe, expect, it } from 'vitest';
import { computeSellerReadiness } from './legal-entity-readiness.js';
import type { LegalEntitySellerRecord } from './legal-entity-seller.validation.js';

const baseEntity = (
  overrides: Partial<LegalEntitySellerRecord> = {},
): LegalEntitySellerRecord => ({
  country_iso: 'AT',
  name: 'Example GmbH',
  address_street: 'Hauptstraße 1',
  address_line2: null,
  address_zip: '1010',
  address_city: 'Wien',
  tax_number: null,
  vat_id: 'ATU12345678',
  iban: null,
  bic: null,
  bank_name: null,
  email: null,
  phone: null,
  registration_number: null,
  registration_court: null,
  representatives: null,
  payment_terms_days: 14,
  payment_terms_text: 'Payable within 14 days',
  ...overrides,
});

describe('legal-entity-readiness', () => {
  it('does not accept an AT tax number in place of VAT', () => {
    expect(
      computeSellerReadiness(
        baseEntity({ vat_id: ' ', tax_number: '12/345/6789' }),
      ),
    ).toEqual({
      isReady: false,
      missingFields: ['vat_id'],
    });
  });

  it('accepts DE readiness with only VAT', () => {
    expect(
      computeSellerReadiness(
        baseEntity({ country_iso: 'DE', vat_id: 'DE123456789' }),
      ),
    ).toEqual({
      isReady: true,
      missingFields: [],
    });
  });

  it('marks a complete AT profile as ready', () => {
    expect(computeSellerReadiness(baseEntity())).toEqual({
      isReady: true,
      missingFields: [],
    });
  });

  it('requires DE tax number or VAT ID', () => {
    const readiness = computeSellerReadiness(
      baseEntity({
        country_iso: 'DE',
        vat_id: null,
        tax_number: null,
      }),
    );

    expect(readiness.isReady).toBe(false);
    expect(readiness.missingFields).toContain('tax_number_or_vat_id');
  });

  it('accepts DE readiness with only a tax number', () => {
    const readiness = computeSellerReadiness(
      baseEntity({
        country_iso: 'DE',
        vat_id: null,
        tax_number: '12/345/67890',
      }),
    );

    expect(readiness.isReady).toBe(true);
  });

  it('requires the payment term days, not the text', () => {
    const readiness = computeSellerReadiness(
      baseEntity({ payment_terms_days: null, payment_terms_text: null }),
    );

    expect(readiness.missingFields).toEqual(['payment_terms_days']);
  });

  it.each([null, '', '  '])(
    'AUT-3404: is ready with payment days and the text %j',
    (paymentTermsText) => {
      expect(
        computeSellerReadiness(
          baseEntity({ payment_terms_text: paymentTermsText }),
        ),
      ).toEqual({ isReady: true, missingFields: [] });
    },
  );
});
