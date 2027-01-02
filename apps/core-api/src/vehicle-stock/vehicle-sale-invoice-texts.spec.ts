import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  loadSaleDocumentLanguage,
  vehicleInvoiceDescription,
} from './vehicle-sale-invoice-texts.js';
import { tradeInOffset } from './vehicle-trade-in.js';

const audi = {
  year: 2020,
  make: 'Audi',
  model: 'A4',
  vin: 'WAUZZZ00000000001',
  plate: 'W-12345A',
  mileage: 80000,
};

describe('vehicle texts on the sale invoice (AUT-3584)', () => {
  it('names the sold car in German', () => {
    expect(vehicleInvoiceDescription(audi, 'de')).toBe(
      'Audi A4, Baujahr 2020, FIN WAUZZZ00000000001, Kennzeichen W-12345A, 80.000 km',
    );
  });

  it('names the sold car in English for an English document', () => {
    expect(vehicleInvoiceDescription(audi, 'en')).toBe(
      'Audi A4, model year 2020, VIN WAUZZZ00000000001, plate W-12345A, 80.000 km',
    );
  });

  it('leaves out what is unknown', () => {
    expect(
      vehicleInvoiceDescription(
        { year: 0, make: 'Audi', model: 'A4', vin: null },
        'de',
      ),
    ).toBe('Audi A4');
  });

  it.each([
    ['de', 'VW Polo, Baujahr 2014, FIN WVWZZZ00000000002'],
    ['en', 'VW Polo, model year 2014, VIN WVWZZZ00000000002'],
  ] as const)(
    'names the trade-in without plate and mileage (%s)',
    (language, description) => {
      const purchase = {
        ...audi,
        year: 2014,
        make: 'VW',
        model: 'Polo',
        vin: 'WVWZZZ00000000002',
        purchase_price: new Prisma.Decimal(5000),
      };

      expect(tradeInOffset(purchase, language).description).toBe(description);
    },
  );

  it.each([
    ['en', 'de', 'en'],
    [null, 'en', 'en'],
    [null, undefined, 'de'],
  ] as const)(
    'takes the buyer language %s over the tenant language %s',
    async (preferred, tenantLocale, language) => {
      const tx = {
        tenant: {
          findFirst: vi
            .fn()
            .mockResolvedValue(
              tenantLocale ? { default_locale: tenantLocale } : null,
            ),
        },
      } as unknown as Prisma.TransactionClient;

      await expect(
        loadSaleDocumentLanguage(tx, 'tenant-1', {
          preferred_language: preferred,
        }),
      ).resolves.toBe(language);
    },
  );
});
