import {
  storageFeePeriod,
  feeOpenPeriod,
  planStorageFee,
} from './tyre-storage-fee.helpers.js';

const swap = {
  summer_swap_month: 4,
  summer_swap_day: 15,
  winter_swap_month: 10,
  winter_swap_day: 15,
  due_for_swap_days: 14,
};
const fee = { storage_fee_cents: 4500, storage_fee_description: null };

describe('storageFeePeriod', () => {
  it.each([
    ['2026-03-31T12:00:00Z', '2025-W'],
    ['2026-04-01T00:00:00Z', '2026-S'],
    ['2026-04-14T12:00:00Z', '2026-S'],
    ['2026-04-16T00:00:00Z', '2026-S'],
    ['2026-09-30T23:59:00Z', '2026-S'],
    ['2026-10-01T00:00:00Z', '2026-W'],
    ['2026-10-16T00:00:00Z', '2026-W'],
    ['2026-12-31T23:00:00Z', '2026-W'],
    ['2027-01-02T08:00:00Z', '2026-W'],
  ])('maps %s to %s', (iso, expected) => {
    expect(storageFeePeriod(swap, new Date(iso))).toBe(expected);
  });

  it('handles swap days given in the other order', () => {
    const inverted = {
      summer_swap_month: 10,
      summer_swap_day: 1,
      winter_swap_month: 3,
      winter_swap_day: 1,
      due_for_swap_days: 0,
    };
    expect(storageFeePeriod(inverted, new Date('2026-02-01T00:00:00Z'))).toBe(
      '2025-S',
    );
    expect(storageFeePeriod(inverted, new Date('2026-05-01T00:00:00Z'))).toBe(
      '2026-W',
    );
  });
});

describe('feeOpenPeriod', () => {
  it('is null while no fee is configured', () => {
    expect(
      feeOpenPeriod(
        { ...swap, ...fee, storage_fee_cents: null },
        new Date('2026-11-01T00:00:00Z'),
      ),
    ).toBeNull();
  });

  it('is the current season once a fee is configured', () => {
    expect(
      feeOpenPeriod({ ...swap, ...fee }, new Date('2026-11-01T00:00:00Z')),
    ).toBe('2026-W');
  });
});

describe('planStorageFee', () => {
  const asOf = new Date('2026-11-01T00:00:00Z');

  it('uses the configured text, or the default when empty', () => {
    const custom = planStorageFee({
      settings: { ...swap, ...fee, storage_fee_description: ' Lager ' },
      orderId: 'o1',
      billedPeriod: null,
      asOf,
    });
    expect(custom).toEqual({
      orderId: 'o1',
      period: '2026-W',
      cents: 4500,
      description: 'Lager',
    });
    expect(
      planStorageFee({
        settings: { ...swap, ...fee },
        orderId: 'o1',
        billedPeriod: '2025-W',
        asOf,
      }).description,
    ).toBe('Reifeneinlagerung');
  });

  it('refuses the same season twice with its own error code', () => {
    expect(() =>
      planStorageFee({
        settings: { ...swap, ...fee },
        orderId: 'o1',
        billedPeriod: '2026-W',
        asOf,
      }),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ code: 'TYRE_FEE_ALREADY_BILLED' }),
      }),
    );
  });
});
