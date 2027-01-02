import { describe, expect, it } from 'vitest';
import { LegalEntityCountry, RksvMode, VatTaxation } from '@prisma/client';
import { assertFiscalModeSavable } from './fiscal-mode.validation.js';

function entity(
  country: LegalEntityCountry,
  mode: RksvMode = RksvMode.OFF,
  taxation: VatTaxation | null = null,
) {
  return { country_iso: country, rksv_mode: mode, vat_taxation: taxation };
}

function codeOf(run: () => void): string | null {
  try {
    run();
    return null;
  } catch (error) {
    return (error as { response: { code: string } }).response.code;
  }
}

describe('assertFiscalModeSavable (AUT-4488)', () => {
  it.each([
    ['DE', 'REQUIRED_ACP_RKSV'],
    ['AT', 'REQUIRED_ACP_TSE'],
  ] as const)('case 1: refuses %s with %s', (country, rksvMode) => {
    expect(
      codeOf(() =>
        assertFiscalModeSavable(entity(country), {
          rksvMode,
          vatTaxation: 'AGREED',
        }),
      ),
    ).toBe('FISCAL_MODE_NOT_AVAILABLE_FOR_COUNTRY');
  });

  it.each([
    ['AT', 'REQUIRED_ACP_RKSV'],
    ['AT', 'REQUIRED_EXTERNAL_KASSE'],
    ['DE', 'REQUIRED_EXTERNAL_KASSE'],
    ['DE', 'OFF'],
  ] as const)(
    'accepts %s with %s without a taxation answer',
    (country, rksvMode) => {
      expect(
        codeOf(() => assertFiscalModeSavable(entity(country), { rksvMode })),
      ).toBeNull();
    },
  );

  it('case 28: refuses a company taxed on payments received', () => {
    expect(
      codeOf(() =>
        assertFiscalModeSavable(entity('DE'), {
          rksvMode: 'REQUIRED_ACP_TSE',
          vatTaxation: 'RECEIVED',
        }),
      ),
    ).toBe('FISCAL_MODE_NOT_AVAILABLE_FOR_TAXATION');
  });

  it('refuses changing the answer to payments received while the mode is on', () => {
    const stored = entity('DE', RksvMode.REQUIRED_ACP_TSE, VatTaxation.AGREED);
    expect(
      codeOf(() =>
        assertFiscalModeSavable(stored, { vatTaxation: 'RECEIVED' }),
      ),
    ).toBe('FISCAL_MODE_NOT_AVAILABLE_FOR_TAXATION');
    expect(
      codeOf(() => assertFiscalModeSavable(stored, { vatTaxation: null })),
    ).toBe('FISCAL_MODE_TAXATION_REQUIRED');
  });

  it('takes the stored answer when only the mode is sent', () => {
    expect(
      codeOf(() =>
        assertFiscalModeSavable(
          entity('DE', RksvMode.OFF, VatTaxation.AGREED),
          {
            rksvMode: 'REQUIRED_ACP_TSE',
          },
        ),
      ),
    ).toBeNull();
    expect(
      codeOf(() =>
        assertFiscalModeSavable(entity('DE'), {
          rksvMode: 'REQUIRED_ACP_TSE',
        }),
      ),
    ).toBe('FISCAL_MODE_TAXATION_REQUIRED');
  });

  it('leaves a save that touches neither field alone', () => {
    expect(
      codeOf(() =>
        assertFiscalModeSavable(entity('DE', RksvMode.REQUIRED_ACP_RKSV), {}),
      ),
    ).toBeNull();
  });
});
