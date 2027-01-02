import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  legalEntitySummaries,
  oldestSnapshotDay,
  withOverdueAmounts,
} from './legacy-open-item-entities.js';

describe('oldestSnapshotDay', () => {
  it('takes the oldest date and marks differing dates', () => {
    const days = [
      { legal_entity_id: 'a', as_of: '2026-12-18' },
      { legal_entity_id: 'b', as_of: '2026-11-29' },
    ];
    expect(oldestSnapshotDay(days)).toEqual({
      as_of: '2026-11-29',
      mixed_as_of: true,
    });
    expect(oldestSnapshotDay([...days].reverse()).as_of).toBe('2026-11-29');
  });

  it('is not mixed for one shared date and empty for no snapshot', () => {
    const day = { legal_entity_id: 'a', as_of: '2026-12-18' };
    expect(
      oldestSnapshotDay([day, { ...day, legal_entity_id: 'b' }]).mixed_as_of,
    ).toBe(false);
    expect(oldestSnapshotDay([])).toEqual({ as_of: null, mixed_as_of: false });
  });
});

describe('withOverdueAmounts', () => {
  it('adds up only the overdue items of each legal entity', () => {
    const row = (legal_entity_id: string, amount: string) => ({
      legal_entity_id,
      remaining_amount: new Prisma.Decimal(amount),
      payload_json: {},
    });
    expect(
      withOverdueAmounts(
        [{ legal_entity_id: 'a' }, { legal_entity_id: 'b' }],
        [row('a', '70'), row('a', '5')],
        '2026-12-05',
      ),
    ).toEqual([
      { legal_entity_id: 'a', overdue_amount: '75.00' },
      { legal_entity_id: 'b', overdue_amount: '0.00' },
    ]);
  });
});

describe('legalEntitySummaries', () => {
  it('gives each entity its own date and filtered sum, sorted by name, scoped to the tenant', async () => {
    const all = { tenant_id: 't1' };
    const filtered = { tenant_id: 't1', customer_id: 'c1' };
    const groupBy = vi.fn(({ where }: { where: typeof all }) =>
      Promise.resolve(
        where === filtered
          ? [
              {
                legal_entity_id: 'a',
                _sum: { remaining_amount: new Prisma.Decimal('15') },
                _count: { _all: 1 },
              },
            ]
          : [{ legal_entity_id: 'a' }, { legal_entity_id: 'b' }],
      ),
    );
    const findFirst = vi.fn(
      ({ where }: { where: { legal_entity_id: string } }) =>
        Promise.resolve({
          payload_json: {
            balance_as_of:
              where.legal_entity_id === 'a' ? '2026-11-29' : '2026-12-18',
          },
        }),
    );
    const findMany = vi.fn(() =>
      Promise.resolve([
        { id: 'a', name: 'Zweite' },
        { id: 'b', name: 'Erste' },
      ]),
    );

    await expect(
      legalEntitySummaries(
        {
          legacyDocument: { groupBy, findFirst },
          legalEntity: { findMany },
        } as never,
        't1',
        all,
        filtered,
      ),
    ).resolves.toEqual([
      {
        legal_entity_id: 'b',
        name: 'Erste',
        as_of: '2026-12-18',
        count: 0,
        remaining_amount: '0.00',
      },
      {
        legal_entity_id: 'a',
        name: 'Zweite',
        as_of: '2026-11-29',
        count: 1,
        remaining_amount: '15.00',
      },
    ]);
    expect(findMany).toHaveBeenCalledWith({
      where: { tenant_id: 't1', id: { in: ['a', 'b'] } },
      select: { id: true, name: true },
    });
  });
});
