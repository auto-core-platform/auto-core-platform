import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  hasLoanerRateInput,
  resolveLoanerAgreedRate,
} from './loaner-booking-rate.helpers.js';

const base = (cents: number | null, reason: string | null = null) => ({
  agreed_daily_rate_cents: cents,
  daily_rate_reason: reason,
});

describe('resolveLoanerAgreedRate (AUT-3994)', () => {
  it('keeps the base without an input, also without a rate or free', () => {
    for (const cents of [3900, null, 0]) {
      expect(resolveLoanerAgreedRate({}, base(cents))).toEqual(base(cents));
    }
  });

  it('takes an agreed rate and drops the reason of the old one', () => {
    expect(
      resolveLoanerAgreedRate({ dailyRateCents: 2000 }, base(0, 'Goodwill')),
    ).toEqual(base(2000));
  });

  it('makes a loan free only with a reason', () => {
    expect(
      resolveLoanerAgreedRate(
        { dailyRateCents: 0, dailyRateReason: ' Stammkunde ' },
        base(3900),
      ),
    ).toEqual(base(0, 'Stammkunde'));
    for (const input of [
      { dailyRateCents: 0 },
      { dailyRateCents: 0, dailyRateReason: '  ' },
    ]) {
      expect(() => resolveLoanerAgreedRate(input, base(3900))).toThrow(
        BadRequestException,
      );
    }
  });

  it('does not let the reason of a free loan be cleared', () => {
    expect(() =>
      resolveLoanerAgreedRate({ dailyRateReason: '' }, base(0, 'Goodwill')),
    ).toThrow(BadRequestException);
  });

  it('knows whether a request sets the rate', () => {
    expect(hasLoanerRateInput({})).toBe(false);
    expect(hasLoanerRateInput({ dailyRateCents: 0 })).toBe(true);
    expect(hasLoanerRateInput({ dailyRateReason: 'x' })).toBe(true);
  });
});
