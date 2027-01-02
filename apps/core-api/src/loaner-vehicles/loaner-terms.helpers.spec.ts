import { describe, expect, it } from 'vitest';
import type { LoanerTermsVersion } from '@prisma/client';
import { namedDrivers, resolveTermsText } from './loaner-terms.helpers.js';

const version = (overrides: Partial<LoanerTermsVersion> = {}) =>
  ({
    language: 'de',
    body: '{drivers}|{countries}|{accidentPhone}|{vignette}|{casco}|{retentionMonths}|{processingFee}|{fuelSurcharge}|{unknown}',
    accident_phone: null,
    fuel_surcharge_cents: null,
    fine_processing_cents: null,
    vignette: true,
    casco: false,
    ...overrides,
  }) as LoanerTermsVersion;

describe('resolveTermsText (AUT-3992)', () => {
  it('fills the placeholders and leaves optional fees out when empty', () => {
    expect(
      resolveTermsText(version(), {
        countries: 'Italien',
        retentionMonths: 13,
      }),
    ).toBe('{drivers}|Italien|die Werkstatt|ja|nein|13|||{unknown}');
  });

  it('adds the fee sentences in the language of the version', () => {
    const text = resolveTermsText(
      version({
        language: 'en',
        body: 'A{processingFee}B{fuelSurcharge}',
        fine_processing_cents: 2500,
        fuel_surcharge_cents: 1000,
      }),
      { countries: null, retentionMonths: 12 },
    );
    expect(text).toBe(
      'A We charge €25.00 for handling each fine.B + €10.00 handling',
    );
  });
});

describe('namedDrivers', () => {
  const address = {
    address_street: null,
    address_zip: '1010',
    address_city: 'Wien',
  };
  const customer = {
    ...address,
    first_name: 'Erika',
    last_name: 'Muster',
    company_name: null,
  };
  const other = { ...address, is_customer: false, name: 'Max Fahrer' };

  it('lists only the drivers of the hand-over and drops purged ones', () => {
    const purged = {
      is_customer: false,
      name: null,
      address_street: null,
      address_zip: null,
      address_city: null,
    };

    expect(namedDrivers({ customer, drivers: [other, purged] })).toBe(
      'Max Fahrer, 1010 Wien',
    );
    expect(
      namedDrivers({ customer, drivers: [{ ...purged, is_customer: true }] }),
    ).toBe('Erika Muster, 1010 Wien');
  });

  it('names the customer before the hand-over', () => {
    expect(namedDrivers({ customer, drivers: [] })).toBe(
      'Erika Muster, 1010 Wien',
    );
  });
});
