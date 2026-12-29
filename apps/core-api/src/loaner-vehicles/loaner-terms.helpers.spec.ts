import type { LoanerTermsVersion } from '@prisma/client';
import { resolveTermsText } from './loaner-terms.helpers.js';

const version = (overrides: Partial<LoanerTermsVersion> = {}) =>
  ({
    language: 'de',
    body: '{drivers}|{countries}|{accidentPhone}|{vignette}|{casco}|{retentionMonths}|{processingFee}|{fuelSurcharge}|{unknown}',
    countries_abroad: null,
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
        drivers: ['Erika Muster', 'Max Muster'],
        retentionMonths: 13,
      }),
    ).toBe(
      'Erika Muster; Max Muster|keine|die Werkstatt|ja|nein|13|||{unknown}',
    );
  });

  it('adds the fee sentences in the language of the version', () => {
    const text = resolveTermsText(
      version({
        language: 'en',
        body: 'A{processingFee}B{fuelSurcharge}',
        fine_processing_cents: 2500,
        fuel_surcharge_cents: 1000,
      }),
      { drivers: [], retentionMonths: 12 },
    );
    expect(text).toBe(
      'A We charge €25.00 for handling each fine.B + €10.00 handling',
    );
  });
});
