import { describe, expect, it } from 'vitest';
import { UnprocessableEntityException } from '@nestjs/common';
import {
  MARGIN_SCHEME_LEGAL_NOTES,
  MARGIN_SCHEME_SELLER_COUNTRY_UNSUPPORTED_CODE,
  assertMarginSchemeSellerCountrySupported,
  resolveMarginSchemeLegalNote,
} from './margin-scheme-legal-notes.js';

describe('margin-scheme-legal-notes', () => {
  it('returns German statutory wording for DE sellers', () => {
    expect(resolveMarginSchemeLegalNote('DE')).toBe(
      MARGIN_SCHEME_LEGAL_NOTES.DE,
    );
    expect(MARGIN_SCHEME_LEGAL_NOTES.DE).toContain('§ 25a UStG');
    expect(MARGIN_SCHEME_LEGAL_NOTES.DE).toContain(
      'Gebrauchtgegenstände/Sonderregelung',
    );
    expect(MARGIN_SCHEME_LEGAL_NOTES.DE).not.toContain('§ 24 UStG');
  });

  it('returns Austrian wording for AT sellers', () => {
    expect(resolveMarginSchemeLegalNote('AT')).toBe(
      MARGIN_SCHEME_LEGAL_NOTES.AT,
    );
    expect(MARGIN_SCHEME_LEGAL_NOTES.AT).not.toContain('§ 25a');
  });

  it.each([undefined, null, '', 'CH', 'US', 'at', ' DE '])(
    'preserves the error payload for %o',
    (country) => {
      expect(() => resolveMarginSchemeLegalNote(country)).toThrow(
        UnprocessableEntityException,
      );
      try {
        resolveMarginSchemeLegalNote(country);
      } catch (error) {
        expect((error as UnprocessableEntityException).getResponse()).toEqual({
          code: 'MARGIN_SCHEME_SELLER_COUNTRY_UNSUPPORTED',
          message:
            'Margin-scheme invoices require a supported seller country (DE or AT).',
          countryIso: country ?? null,
        });
      }
    },
  );

  it('fails closed for missing or unsupported seller countries', () => {
    for (const country of [undefined, null, '', 'CH', 'US']) {
      expect(() => assertMarginSchemeSellerCountrySupported(country)).toThrow(
        UnprocessableEntityException,
      );
      try {
        assertMarginSchemeSellerCountrySupported(country);
      } catch (error) {
        expect(error).toMatchObject({
          response: {
            code: MARGIN_SCHEME_SELLER_COUNTRY_UNSUPPORTED_CODE,
          },
        });
      }
    }
  });
});
