import { describe, expect, it } from 'vitest';
import { InvoiceTaxCase, InvoiceTaxMode, Prisma } from '@prisma/client';
import { euVatIdCountry } from './eu-vat-id.js';
import {
  assertViesConfirmed,
  buildSnapshotTaxCase,
  isNewVehicle,
  assertNoDownPaymentOnTaxCase,
  missingTaxCaseConditions,
  parseTaxCaseEvidence,
  assertViesDateNotFuture,
  suggestTaxCase,
  withTaxCaseRates,
  type TaxCaseContext,
} from './tax-case.js';

const NOW = new Date();
const monthsAgo = (months: number) => {
  const date = new Date(NOW);
  date.setUTCMonth(date.getUTCMonth() - months);
  return date;
};

function context(overrides: Partial<TaxCaseContext> = {}): TaxCaseContext {
  return {
    kind: 'SALES',
    taxMode: InvoiceTaxMode.STANDARD,
    seller: { country_iso: 'AT', vat_id: 'ATU12345678' },
    customer: {
      type: 'COMPANY',
      vat_id: 'DE123456789',
      address_country: 'DE',
    },
    on: NOW,
    ...overrides,
  };
}

const thirdCountryCompany = {
  type: 'COMPANY' as const,
  vat_id: null,
  address_country: 'CH',
};

describe('invoice tax cases (AUT-3330)', () => {
  it.each([
    ['ATU12345678', 'AT'],
    ['de 123 456 789', 'DE'],
    ['EL123456789', 'GR'],
    ['DE12345', null],
    ['CHE123456788', null],
    [null, null],
  ])('reads the EU country of the UID %s', (vatId, country) => {
    expect(euVatIdCountry(vatId)).toBe(country);
  });

  it('offers the walk-in customer no tax-free case (AUT-3368)', () => {
    const walkIn = context({
      customer: { type: 'PRIVATE', vat_id: null, address_country: null },
    });

    for (const taxCase of [
      'IC_SUPPLY',
      'REVERSE_CHARGE',
      'EXPORT',
      'THIRD_COUNTRY_SERVICE',
    ] as const) {
      expect(missingTaxCaseConditions(taxCase, walkIn)).not.toEqual([]);
    }
  });

  it('offers EU supply and reverse charge to a company with a UID from another EU country', () => {
    expect(missingTaxCaseConditions('IC_SUPPLY', context())).toEqual([]);
    expect(missingTaxCaseConditions('REVERSE_CHARGE', context())).toEqual([]);
    expect(suggestTaxCase(context())).toBe(InvoiceTaxCase.IC_SUPPLY);
  });

  it('refuses a tax-free EU case without a valid UID of another EU country', () => {
    const domesticUid = context({
      customer: {
        type: 'COMPANY',
        vat_id: 'ATU87654321',
        address_country: 'AT',
      },
    });
    expect(missingTaxCaseConditions('IC_SUPPLY', domesticUid)).toEqual([
      'customer_uid_not_other_eu',
      'customer_country_not_other_eu',
    ]);
    const malformed = context({
      customer: { type: 'PRIVATE', vat_id: 'DE1', address_country: 'DE' },
      seller: { country_iso: 'AT', vat_id: null },
    });
    expect(missingTaxCaseConditions('REVERSE_CHARGE', malformed)).toEqual([
      'customer_not_company',
      'customer_uid',
      'seller_uid',
    ]);
    expect(suggestTaxCase(malformed)).toBe(InvoiceTaxCase.DOMESTIC);
  });

  it('keeps a workshop order with labour a service and parts only a supply', () => {
    expect(
      missingTaxCaseConditions('IC_SUPPLY', context({ kind: 'SERVICE' })),
    ).toEqual(['document_kind']);
    expect(
      missingTaxCaseConditions(
        'REVERSE_CHARGE',
        context({ kind: 'WORKSHOP_PARTS' }),
      ),
    ).toEqual(['document_kind']);
  });

  it('allows a private export only for goods leaving the EU from a sale', () => {
    const privateSwiss = {
      type: 'PRIVATE' as const,
      vat_id: null,
      address_country: 'CH',
    };
    expect(
      missingTaxCaseConditions(
        'EXPORT',
        context({ customer: privateSwiss, kind: 'VEHICLE_SALE' }),
      ),
    ).toEqual([]);
    expect(
      missingTaxCaseConditions(
        'EXPORT',
        context({ customer: privateSwiss, kind: 'WORKSHOP_PARTS' }),
      ),
    ).toEqual(['customer_not_company']);
    expect(
      missingTaxCaseConditions(
        'EXPORT',
        context({ customer: privateSwiss, kind: 'SALES' }),
      ),
    ).toEqual(['customer_not_company']);
    expect(
      suggestTaxCase(context({ customer: privateSwiss, kind: 'SALES' })),
    ).toBe(InvoiceTaxCase.DOMESTIC);
    expect(
      missingTaxCaseConditions(
        'THIRD_COUNTRY_SERVICE',
        context({ customer: privateSwiss }),
      ),
    ).toEqual(['customer_not_company']);
    expect(
      missingTaxCaseConditions(
        'THIRD_COUNTRY_SERVICE',
        context({ customer: thirdCountryCompany }),
      ),
    ).toEqual([]);
  });

  it('never frees a margin-scheme car or one the VIES check rejected', () => {
    expect(
      missingTaxCaseConditions(
        'EXPORT',
        context({ taxMode: InvoiceTaxMode.MARGIN_SCHEME }),
      ),
    ).toEqual(['margin_scheme']);
    expect(
      missingTaxCaseConditions('REVERSE_CHARGE', context(), {
        viesResult: 'INVALID',
      }),
    ).toEqual(['vies_invalid']);
  });

  it('blocks the EU supply of a new vehicle', () => {
    const old = { first_registration_date: monthsAgo(24), mileage: 40_000 };
    expect(isNewVehicle(old, NOW)).toBe(false);
    expect(isNewVehicle({ ...old, mileage: 6000 }, NOW)).toBe(true);
    expect(
      isNewVehicle({ ...old, first_registration_date: monthsAgo(5) }, NOW),
    ).toBe(true);
    expect(isNewVehicle({ ...old, first_registration_date: null }, NOW)).toBe(
      true,
    );
    expect(
      missingTaxCaseConditions(
        'IC_SUPPLY',
        context({
          kind: 'VEHICLE_SALE',
          vehicle: { ...old, mileage: 100 },
        }),
      ),
    ).toEqual(['new_vehicle']);
  });

  it.each([
    [
      'AT',
      'ATU12345678',
      'Übergang der Steuerschuld auf den Leistungsempfänger (Reverse Charge)',
    ],
    ['DE', 'DE999999999', 'Steuerschuldnerschaft des Leistungsempfängers'],
  ] as const)(
    'words reverse charge for a seller in %s',
    (country, vatId, text) => {
      const snapshot = buildSnapshotTaxCase(
        'REVERSE_CHARGE',
        context({
          seller: { country_iso: country, vat_id: vatId },
          customer: {
            type: 'COMPANY',
            vat_id: 'FR 12 345678901',
            address_country: 'FR',
          },
        }),
        {},
      );
      expect(snapshot).toMatchObject({
        legal_text: text,
        seller_vat_id: vatId,
        customer_vat_id: 'FR12345678901',
      });
    },
  );

  it('freezes nothing for a domestic invoice', () => {
    expect(buildSnapshotTaxCase('DOMESTIC', context(), {})).toBeUndefined();
  });

  it('asks for a VIES check or its confirmation on EU cases only', () => {
    const open = buildSnapshotTaxCase('IC_SUPPLY', context(), {})!;
    expect(() => assertViesConfirmed(open)).toThrow();
    expect(() =>
      assertViesConfirmed({ ...open, vies_missing_confirmed: true }),
    ).not.toThrow();
    const exported = buildSnapshotTaxCase(
      'EXPORT',
      context({ customer: thirdCountryCompany }),
      {},
    )!;
    expect(() => assertViesConfirmed(exported)).not.toThrow();
  });

  it('bills the lines of a tax-free case at 0 % without their gross prices', () => {
    const invoice = {
      items: [
        {
          tax_rate: new Prisma.Decimal(20),
          tax_reason: null,
          gross_unit_price: new Prisma.Decimal(120),
          line_discount_gross: null,
        },
      ],
    };
    expect(withTaxCaseRates(invoice, 'DOMESTIC')).toBe(invoice);
    const [line] = withTaxCaseRates(invoice, 'EXPORT').items;
    expect(line.tax_rate.toNumber()).toBe(0);
    expect(line.gross_unit_price).toBeNull();
  });
});

describe('VIES check of a tax case (AUT-3330)', () => {
  const snapshot = (viesCheckedOn: string | null) =>
    buildSnapshotTaxCase('REVERSE_CHARGE', context(), {
      viesResult: 'VALID',
      viesCheckedOn,
    })!;

  it('counts a check only with result and date', () => {
    expect(() => assertViesConfirmed(snapshot(null))).toThrow(
      'Record the VIES check',
    );
    expect(() => assertViesConfirmed(snapshot('2026-01-05'))).not.toThrow();
  });

  it('refuses a check dated in the future', () => {
    expect(() => assertViesDateNotFuture('2026-01-06', '2026-01-05')).toThrow(
      'cannot be in the future',
    );
    expect(() =>
      assertViesDateNotFuture('2026-01-05', '2026-01-05'),
    ).not.toThrow();
  });

  it('drops the check and its confirmation when the UID changed', () => {
    const stored = {
      viesResult: 'VALID',
      viesCheckedOn: '2026-01-05',
      viesMissingConfirmed: true,
      proofPresent: true,
      viesVatId: 'DE123456789',
    };

    expect(parseTaxCaseEvidence(stored, 'DE 123 456 789')).toEqual(stored);
    expect(parseTaxCaseEvidence(stored, 'DE999999999')).toEqual({
      proofPresent: true,
    });
  });
});

describe('down payments on a tax case (AUT-3330)', () => {
  const taxCase = buildSnapshotTaxCase('REVERSE_CHARGE', context(), {});

  it('refuses a tax-free invoice that deducts a down payment', () => {
    expect(() => assertNoDownPaymentOnTaxCase(taxCase, [{}])).toThrow(
      'down payment',
    );
  });

  it('allows a tax-free invoice without one and a domestic one with one', () => {
    expect(() =>
      assertNoDownPaymentOnTaxCase(taxCase, undefined),
    ).not.toThrow();
    expect(() => assertNoDownPaymentOnTaxCase(undefined, [{}])).not.toThrow();
  });
});
