import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { resolveCountryPack } from '../common/country-pack/country-pack.registry.js';
import {
  buildLegalEntitySellerUpdateData,
  isValidBic,
  isValidIban,
  normalizeOptionalString,
  type LegalEntitySellerRecord,
} from './legal-entity-seller.validation.js';

const baseEntity = (): LegalEntitySellerRecord => ({
  country_iso: 'AT',
  name: 'Example GmbH',
  address_street: null,
  address_line2: null,
  address_zip: null,
  address_city: null,
  tax_number: null,
  vat_id: null,
  iban: null,
  bic: null,
  bank_name: null,
  email: null,
  phone: null,
  registration_number: null,
  registration_court: null,
  representatives: null,
  payment_terms_days: 14,
  payment_terms_text: null,
});

function issuesOf(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    if (error instanceof BadRequestException) {
      const body = error.getResponse() as {
        code: string;
        field_issues: unknown;
      };
      expect(body.code).toBe('LEGAL_ENTITY_VALIDATION_FAILED');
      return body.field_issues;
    }
    throw error;
  }
  throw new Error('expected BadRequestException');
}

describe('legal-entity-seller.validation', () => {
  describe('normalizeOptionalString', () => {
    it('trims and preserves non-empty values', () => {
      expect(normalizeOptionalString('  Main Street  ')).toBe('Main Street');
    });

    it('returns null for blank strings', () => {
      expect(normalizeOptionalString('   ')).toBeNull();
    });
  });

  describe('format validators', () => {
    it('accepts a valid Austrian IBAN', () => {
      expect(isValidIban('AT611904300234573201')).toBe(true);
    });

    it('rejects IBANs with the wrong country length', () => {
      expect(isValidIban('AT6119043002345732011')).toBe(false);
      expect(isValidIban('DE89370400440532013000')).toBe(true);
      expect(isValidIban('DE8937040044053201300')).toBe(false);
    });

    it('rejects an invalid IBAN checksum', () => {
      expect(isValidIban('AT611904300234573202')).toBe(false);
    });

    it('accepts a valid BIC', () => {
      expect(isValidBic('BKAUATWW')).toBe(true);
    });

    it('accepts a valid DE VAT ID', () => {
      expect(resolveCountryPack('DE').validateVatId('DE123456789')).toBe(true);
    });

    it('accepts a valid AT UID', () => {
      expect(resolveCountryPack('AT').validateVatId('ATU12345678')).toBe(true);
    });

    it('accepts a valid DE tax number', () => {
      expect(resolveCountryPack('DE').validateTaxNumber('12/345/67890')).toBe(
        true,
      );
    });
  });

  describe('buildLegalEntitySellerUpdateData', () => {
    it('stores UID, IBAN and BIC compact and uppercase', () => {
      expect(
        buildLegalEntitySellerUpdateData(baseEntity(), {
          vatId: 'atu 1234 5678',
          iban: 'at61 1904 3002 3457 3201',
          bic: 'bkau at 22',
        }),
      ).toEqual({
        vat_id: 'ATU12345678',
        iban: 'AT611904300234573201',
        bic: 'BKAUAT22',
      });
    });

    it('clears blank UID to null', () => {
      expect(
        buildLegalEntitySellerUpdateData(baseEntity(), { vatId: '  ' }),
      ).toEqual({ vat_id: null });
    });

    it.each([
      ['AT', '12/345/6789', ' atu 12345678 '],
      ['DE', '12/345/67890', ' de 123456789 '],
    ] as const)(
      'preserves valid %s tax identifiers',
      (country, taxNumber, vatId) => {
        expect(
          buildLegalEntitySellerUpdateData(
            { ...baseEntity(), country_iso: country },
            { taxNumber, vatId },
          ),
        ).toEqual({
          tax_number: taxNumber,
          vat_id: vatId.replace(/\s+/g, '').toUpperCase(),
        });
      },
    );

    it.each(['AT', 'DE'] as const)(
      'reports %s malformed tax identifiers with field and code',
      (country) => {
        expect(
          issuesOf(() =>
            buildLegalEntitySellerUpdateData(
              { ...baseEntity(), country_iso: country },
              { taxNumber: 'invalid', vatId: 'invalid' },
            ),
          ),
        ).toEqual([
          { field: 'taxNumber', code: 'LEGAL_ENTITY_TAX_NUMBER_INVALID' },
          { field: 'vatId', code: 'LEGAL_ENTITY_VAT_ID_INVALID' },
        ]);
      },
    );

    it('reports every invalid field at once, not only the first', () => {
      expect(
        issuesOf(() =>
          buildLegalEntitySellerUpdateData(baseEntity(), {
            iban: 'AT61 1904 3002 3457 3200',
            bic: '123',
            email: 'no-mail',
            vatId: 'ATU1234',
          }),
        ),
      ).toEqual([
        { field: 'iban', code: 'LEGAL_ENTITY_IBAN_INVALID' },
        { field: 'bic', code: 'LEGAL_ENTITY_BIC_INVALID' },
        { field: 'email', code: 'LEGAL_ENTITY_EMAIL_INVALID' },
        { field: 'vatId', code: 'LEGAL_ENTITY_VAT_ID_INVALID' },
      ]);
    });

    it('allows incomplete seller settings', () => {
      const data = buildLegalEntitySellerUpdateData(baseEntity(), {
        addressStreet: 'Hauptstraße 1',
      });

      expect(data.address_street).toBe('Hauptstraße 1');
    });

    it('normalizes blank optional strings to null', () => {
      const data = buildLegalEntitySellerUpdateData(baseEntity(), {
        addressLine2: '   ',
      });

      expect(data.address_line2).toBeNull();
    });

    it('rejects malformed AT UID values', () => {
      expect(() =>
        buildLegalEntitySellerUpdateData(baseEntity(), {
          vatId: 'AT123',
        }),
      ).toThrow(BadRequestException);
    });

    it('rejects malformed IBAN values', () => {
      expect(() =>
        buildLegalEntitySellerUpdateData(baseEntity(), {
          iban: 'AT00INVALID',
        }),
      ).toThrow(BadRequestException);
    });

    it('rejects payment terms outside the allowed range', () => {
      expect(() =>
        buildLegalEntitySellerUpdateData(baseEntity(), {
          paymentTermsDays: 400,
        }),
      ).toThrow(BadRequestException);
    });

    it('rejects null paymentTermsDays because legal entity payment terms are mandatory', () => {
      expect(() =>
        buildLegalEntitySellerUpdateData(baseEntity(), {
          paymentTermsDays: null as unknown as number,
        }),
      ).toThrow(BadRequestException);
    });

    it('rejects a partial update when the stored payment terms are null', () => {
      expect(() =>
        buildLegalEntitySellerUpdateData(
          { ...baseEntity(), payment_terms_days: null },
          { name: 'Renamed GmbH' },
        ),
      ).toThrow(BadRequestException);
    });

    it('accepts explicit 0 paymentTermsDays (due on receipt)', () => {
      const data = buildLegalEntitySellerUpdateData(baseEntity(), {
        paymentTermsDays: 0,
      });

      expect(data.payment_terms_days).toBe(0);
    });

    it('validates DE tax identifiers', () => {
      const data = buildLegalEntitySellerUpdateData(
        { ...baseEntity(), country_iso: 'DE' },
        {
          taxNumber: '12/345/67890',
          vatId: 'DE123456789',
        },
      );

      expect(data.tax_number).toBe('12/345/67890');
      expect(data.vat_id).toBe('DE123456789');
    });
  });
});
