import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  assertPromisedAmount,
  claimShortfall,
  isPartlyApproved,
  nextDifferenceBearer,
  type PromisedAmounts,
} from './warranty-claim.partial.js';

const amount = (value: string) => new Prisma.Decimal(value);

const next = (overrides: Partial<PromisedAmounts> = {}): PromisedAmounts => ({
  type: 'GARANTIE',
  status: 'APPROVED',
  claimed: amount('1200'),
  approved: amount('840'),
  ...overrides,
});

const claim = {
  status: 'APPROVED' as const,
  decisionOutcome: 'APPROVED' as const,
  claimedAmountNet: '1200.00',
  approvedAmountNet: '840.00',
};

describe('partial approval (AUT-4229)', () => {
  it('names what is left open, in cents', () => {
    expect(claimShortfall('1200.00', '839.99')?.toFixed(2)).toBe('360.01');
    expect(claimShortfall('1200.00', '1200.00')).toBeNull();
    // Rows from before the bound may carry more than was claimed.
    expect(claimShortfall('1200.00', '1300.00')).toBeNull();
    expect(claimShortfall('1200.00', null)).toBeNull();
    expect(claimShortfall(null, '840.00')).toBeNull();
  });

  it('is partly approved while approved and after closing, not when rejected', () => {
    expect(isPartlyApproved(claim)).toBe(true);
    expect(isPartlyApproved({ ...claim, status: 'CLOSED' })).toBe(true);
    expect(
      isPartlyApproved({
        ...claim,
        status: 'REJECTED',
        decisionOutcome: 'REJECTED',
      }),
    ).toBe(false);
    expect(
      isPartlyApproved({
        ...claim,
        status: 'SUBMITTED_EXTERNALLY',
        decisionOutcome: null,
      }),
    ).toBe(false);
  });

  it('refuses more than was claimed, and an approval of nothing', () => {
    expect(() => assertPromisedAmount(next())).not.toThrow();
    expect(() =>
      assertPromisedAmount(next({ approved: amount('1200.01') })),
    ).toThrow('at most the claimed amount');
    expect(() => assertPromisedAmount(next({ approved: amount('0') }))).toThrow(
      'above zero',
    );
    expect(() =>
      assertPromisedAmount(next({ status: 'REJECTED', approved: amount('0') })),
    ).not.toThrow();
    expect(() => assertPromisedAmount(next({ approved: null }))).not.toThrow();
  });

  it('keeps the bearer only with an approval that leaves a difference', () => {
    const approved = { ...next(), approvedOutcome: true };
    expect(nextDifferenceBearer(approved, 'CUSTOMER', null)).toBe('CUSTOMER');
    expect(nextDifferenceBearer(approved, undefined, 'INTERNAL')).toBe(
      'INTERNAL',
    );
    expect(nextDifferenceBearer(approved, null, 'INTERNAL')).toBeNull();
    expect(
      nextDifferenceBearer(
        { ...approved, approved: amount('1200') },
        undefined,
        'INTERNAL',
      ),
    ).toBeNull();
    expect(
      nextDifferenceBearer(
        { ...approved, approvedOutcome: false },
        'CUSTOMER',
        null,
      ),
    ).toBeNull();
  });

  it('does not let goodwill bear the difference of a goodwill claim', () => {
    expect(() =>
      nextDifferenceBearer(
        { ...next({ type: 'KULANZ' }), approvedOutcome: true },
        'GOODWILL',
        null,
      ),
    ).toThrow('cannot bear the difference');
  });
});
