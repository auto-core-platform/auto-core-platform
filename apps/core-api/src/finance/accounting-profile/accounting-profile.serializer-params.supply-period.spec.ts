import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  isDatevSupplyPeriodEnabled,
  mergeAccountingProfileSerializerParams,
  parseAccountingProfileSerializerParams,
  serializeAccountingProfileSerializerParams,
} from './accounting-profile.serializer-params.js';

describe('AUT-4535: DATEV date of supply switch', () => {
  it('is off by default and leaves the stored JSON of such a profile unchanged', () => {
    const parsed = parseAccountingProfileSerializerParams({
      datev: { writeSupplyPeriod: false },
    });

    expect(serializeAccountingProfileSerializerParams(parsed)).toEqual({
      datev: { thirdCountryExpenseAccount: null },
    });
    expect(isDatevSupplyPeriodEnabled({})).toBe(false);
    expect(isDatevSupplyPeriodEnabled(null)).toBe(false);
  });

  it('stays on when a later patch does not send it, and switches off on false', () => {
    const on = mergeAccountingProfileSerializerParams(
      {},
      { datev: { writeSupplyPeriod: true } },
    );
    const kept = mergeAccountingProfileSerializerParams(on, {
      datev: { thirdCountryExpenseAccount: '3400' },
    });
    const off = mergeAccountingProfileSerializerParams(kept, {
      datev: { writeSupplyPeriod: false },
    });

    expect(
      isDatevSupplyPeriodEnabled(
        serializeAccountingProfileSerializerParams(kept),
      ),
    ).toBe(true);
    expect(
      isDatevSupplyPeriodEnabled(
        serializeAccountingProfileSerializerParams(off),
      ),
    ).toBe(false);
  });

  it('refuses a value that is not a boolean', () => {
    expect(() =>
      parseAccountingProfileSerializerParams({
        datev: { writeSupplyPeriod: 'yes' },
      }),
    ).toThrow(BadRequestException);
  });
});
