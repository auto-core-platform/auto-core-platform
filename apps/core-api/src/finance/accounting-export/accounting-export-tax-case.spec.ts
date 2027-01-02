import { describe, expect, it } from 'vitest';
import { resolveBmdSteuercode } from './bmd-ntcs-import.serializer.js';
import { resolveRzlSteuercode } from './rzl-fibu-import.serializer.js';

describe('export Steuercode per tax case (AUT-3330)', () => {
  const rzl = {
    vat20: '20',
    vat13: '13',
    vat10: '10',
    icSupply: '41',
    reverseCharge: '42',
    export: '43',
    thirdCountryService: '44',
  };

  it.each([
    ['IC_SUPPLY', '41'],
    ['REVERSE_CHARGE', '42'],
    ['EXPORT', '43'],
    ['THIRD_COUNTRY_SERVICE', '44'],
  ] as const)('writes the code configured for %s', (taxCase, code) => {
    expect(resolveRzlSteuercode('0.00', rzl, taxCase)).toBe(code);
    expect(resolveBmdSteuercode('0.00', rzl, taxCase)).toBe(code);
  });

  it('refuses a tax case without a configured code', () => {
    const none = { vat20: '20', vat13: '13', vat10: '10' };
    expect(() => resolveRzlSteuercode('0.00', none, 'EXPORT')).toThrow(
      'No RZL Steuercode',
    );
    expect(() => resolveBmdSteuercode('0.00', none, 'EXPORT')).toThrow(
      'No BMD Steuercode',
    );
  });
});
