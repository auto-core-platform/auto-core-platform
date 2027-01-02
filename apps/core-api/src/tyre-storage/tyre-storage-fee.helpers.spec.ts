import { describe, expect, it } from 'vitest';
import {
  billedStorageFeePeriod,
  checkInFeePeriod,
  stayFeePeriod,
  isStorageFeeOpen,
  feeOpenPeriod,
  feeOpenPeriodClauses,
  planStorageFee,
  pickStorageFeeTask,
} from './tyre-storage-fee.helpers.js';

const swap = {
  summer_swap_month: 4,
  summer_swap_day: 15,
  winter_swap_month: 10,
  winter_swap_day: 15,
  storage_fee_grace_weeks: 6,
};
const fee = { storage_fee_cents: 4500, storage_fee_description: null };
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe('checkInFeePeriod', () => {
  it.each([
    ['2026-03-15', '2025-W'],
    ['2026-03-16', '2026-S'],
    ['2026-04-16', '2026-S'],
    ['2026-09-14', '2026-S'],
    ['2026-09-15', '2026-W'],
    ['2026-12-31', '2026-W'],
    ['2027-01-02', '2026-W'],
  ])('bills a check-in on %s for %s (30 days ahead)', (iso, expected) => {
    expect(checkInFeePeriod(swap, day(iso))).toBe(expected);
  });

  it('handles swap days given in the other order', () => {
    const inverted = {
      summer_swap_month: 10,
      summer_swap_day: 1,
      winter_swap_month: 3,
      winter_swap_day: 1,
    };
    expect(checkInFeePeriod(inverted, day('2026-01-15'))).toBe('2025-S');
    expect(checkInFeePeriod(inverted, day('2026-05-01'))).toBe('2026-W');
  });
});

describe('stayFeePeriod (AUT-4694)', () => {
  it('keeps the season of the check-in until the grace period after the swap day is over', () => {
    const storedSince = day('2026-10-20');
    expect(stayFeePeriod(swap, storedSince, day('2027-05-26'))).toBe('2026-W');
    expect(stayFeePeriod(swap, storedSince, day('2027-05-27'))).toBe('2027-S');
  });

  it('takes the grace period from the settings', () => {
    const none = { ...swap, storage_fee_grace_weeks: 0 };
    const storedSince = day('2026-10-20');
    expect(stayFeePeriod(none, storedSince, day('2027-04-14'))).toBe('2026-W');
    expect(stayFeePeriod(none, storedSince, day('2027-04-15'))).toBe('2027-S');
  });

  it('counts a set without check-in date by the last swap day past its grace period', () => {
    expect(stayFeePeriod(swap, null, day('2027-05-26'))).toBe('2026-W');
    expect(stayFeePeriod(swap, null, day('2027-05-27'))).toBe('2027-S');
  });
});

/** The defaults of the settings row: swap days 1 March and 1 October. */
const defaults = {
  ...fee,
  summer_swap_month: 3,
  summer_swap_day: 1,
  winter_swap_month: 10,
  winter_swap_day: 1,
  storage_fee_grace_weeks: 6,
};

type StoredSet = { storedSince: string; billedPeriod: string };

const openOn = (
  settings: typeof defaults,
  set: StoredSet,
  iso: string,
): boolean =>
  isStorageFeeOpen(
    settings,
    {
      status: 'IN_STORAGE',
      storedSince: day(set.storedSince),
      billedPeriod: set.billedPeriod,
    },
    day(iso),
  );

/** Reads the filter alternatives the way the database does. */
function filteredAsOpen(
  settings: typeof defaults,
  set: StoredSet,
  iso: string,
): boolean {
  return feeOpenPeriodClauses(settings, day(iso))!.some((clause) => {
    const period = clause.storage_fee_period;
    if (period === null) return false;
    if (typeof period === 'object') {
      return !(period.notIn as string[]).includes(set.billedPeriod);
    }
    const from = (clause.stored_since as { gte: Date }).gte;
    return period === set.billedPeriod && day(set.storedSince) >= from;
  });
}

function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (let at = day(from); at <= day(to); at.setUTCDate(at.getUTCDate() + 1)) {
    days.push(at.toISOString().slice(0, 10));
  }
  return days;
}

describe('a fee covers one stay (AUT-4694)', () => {
  // Stored and billed at a swap, collected at the next one.
  const summerWheels = { storedSince: '2026-10-20', billedPeriod: '2026-W' };
  const winterWheels = { storedSince: '2026-04-05', billedPeriod: '2026-S' };

  it.each([
    ['summer wheels', summerWheels, '2027-04-05'],
    ['winter wheels', winterWheels, '2026-10-20'],
  ])(
    'never opens %s a second time before the collection',
    (_case, set, collected) => {
      for (const iso of daysBetween(set.storedSince, collected)) {
        expect({ iso, open: openOn(defaults, set, iso) }).toEqual({
          iso,
          open: false,
        });
        expect({ iso, open: filteredAsOpen(defaults, set, iso) }).toEqual({
          iso,
          open: false,
        });
      }
    },
  );

  it('opens the next fee for summer wheels still stored 6 weeks after the summer swap day', () => {
    expect(openOn(defaults, summerWheels, '2027-04-11')).toBe(false);
    expect(openOn(defaults, summerWheels, '2027-04-12')).toBe(true);
    expect(filteredAsOpen(defaults, summerWheels, '2027-04-11')).toBe(false);
    expect(filteredAsOpen(defaults, summerWheels, '2027-04-12')).toBe(true);
  });

  it('gives the same result for a reminder window of 28 and of 60 days', () => {
    const result = (due_for_swap_days: number) => {
      const settings = { ...defaults, due_for_swap_days };
      return daysBetween('2026-10-20', '2027-12-31').map((iso) => [
        checkInFeePeriod(settings, day(iso)),
        openOn(settings, summerWheels, iso),
      ]);
    };
    expect(result(60)).toEqual(result(28));
  });

  it('leaves a fee billed for a later season as it is', () => {
    const early = { storedSince: '2026-10-20', billedPeriod: '2027-S' };
    expect(openOn(defaults, early, '2027-02-10')).toBe(false);
    expect(filteredAsOpen(defaults, early, '2027-02-10')).toBe(false);
  });

  it('agrees with the list filter for every day of two years', () => {
    const sets = [
      summerWheels,
      winterWheels,
      { storedSince: '2027-02-01', billedPeriod: '2026-W' },
      { storedSince: '2027-09-20', billedPeriod: '2027-S' },
    ];
    for (const set of sets) {
      for (const iso of daysBetween(set.storedSince, '2028-03-31')) {
        expect({
          iso,
          ...set,
          open: filteredAsOpen(defaults, set, iso),
        }).toEqual({
          iso,
          ...set,
          open: openOn(defaults, set, iso),
        });
      }
    }
  });

  it('is open for a check-in once the billed season is over, never without a fee', () => {
    const collected = {
      status: 'ON_VEHICLE' as const,
      storedSince: null,
      billedPeriod: '2026-W',
    };
    expect(isStorageFeeOpen(defaults, collected, day('2027-01-20'))).toBe(
      false,
    );
    expect(isStorageFeeOpen(defaults, collected, day('2027-02-01'))).toBe(true);
    const noFee = { ...defaults, storage_fee_cents: null };
    expect(isStorageFeeOpen(noFee, collected, day('2027-02-01'))).toBe(false);
  });
});

describe('feeOpenPeriod', () => {
  it('is null while no fee is configured', () => {
    const noFee = { ...swap, ...fee, storage_fee_cents: null };
    expect(feeOpenPeriod(noFee, day('2026-11-01'))).toBeNull();
    expect(feeOpenPeriodClauses(noFee, day('2026-11-01'))).toBeNull();
  });

  it('is the season of a check-in once a fee is configured', () => {
    expect(feeOpenPeriod({ ...swap, ...fee }, day('2026-11-01'))).toBe(
      '2026-W',
    );
  });
});

describe('planStorageFee', () => {
  const asOf = new Date('2026-11-01T00:00:00Z');

  it('uses the configured text, or the default when empty', () => {
    const custom = planStorageFee({
      settings: { ...swap, ...fee, storage_fee_description: ' Lager ' },
      orderId: 'o1',
      asOf,
    });
    expect(custom).toEqual({
      orderId: 'o1',
      settings: expect.objectContaining({ storage_fee_grace_weeks: 6 }),
      asOf,
      cents: 4500,
      customText: 'Lager',
    });
    expect(
      planStorageFee({
        settings: { ...swap, ...fee },
        orderId: 'o1',
        asOf,
      }).customText,
    ).toBeNull();
  });
});

describe('billedStorageFeePeriod', () => {
  const line = (status: 'INTAKE' | 'CANCELLED') => ({
    workshop_task: { workshop_order: { status } },
  });

  it.each([
    ['the line is on a live order', line('INTAKE'), '2026-W'],
    ['the order is cancelled', line('CANCELLED'), null],
    ['the line was deleted', null, null],
  ])('when %s', (_case, storage_fee_line, expected) => {
    expect(
      billedStorageFeePeriod({
        storage_fee_period: '2026-W',
        storage_fee_line,
      }),
    ).toBe(expected);
  });
});

describe('pickStorageFeeTask (AUT-4629)', () => {
  const task = (
    id: string,
    cost_bearer: 'CUSTOMER' | 'WARRANTY' | 'INTERNAL' = 'CUSTOMER',
    title = 'Service',
    lines: string[] = [],
  ) => ({
    id,
    cost_bearer,
    title,
    line_items: lines.map((description) => ({ description })),
  });

  it.each([
    'Reifenwechsel',
    'Radwechsel (Sommer/Winter)',
    'Räder umstecken',
    'Winterreifen-Wechsel',
    'Reifen wechseln',
    'Wheel change',
    'Tyre swap',
  ])('takes the task titled "%s" before an earlier customer task', (title) => {
    const tasks = [task('first'), task('wheels', 'CUSTOMER', title)];
    expect(pickStorageFeeTask(tasks)?.id).toBe('wheels');
  });

  it('finds the wheel change in a labor text', () => {
    const tasks = [
      task('first'),
      task('second', 'WARRANTY', 'Service', ['Radwechsel']),
    ];
    expect(pickStorageFeeTask(tasks)?.id).toBe('second');
  });

  it('otherwise takes the first task the customer pays', () => {
    const tasks = [
      task('warranty', 'WARRANTY', 'Lenkrad wechseln'),
      task('internal', 'INTERNAL', 'Zahnradwechsel'),
      task('customer', 'CUSTOMER', 'Radlager wechseln'),
    ];
    expect(pickStorageFeeTask(tasks)?.id).toBe('customer');
  });

  it('takes none when the order has no wheel change and no customer task', () => {
    expect(pickStorageFeeTask([task('warranty', 'WARRANTY')])).toBeUndefined();
    expect(pickStorageFeeTask([])).toBeUndefined();
  });
});
