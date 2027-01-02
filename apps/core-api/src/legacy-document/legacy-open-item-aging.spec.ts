import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  legacyOpenItemAging,
  legacyOpenItemOverdueWhere,
} from './legacy-open-item-aging.js';

const utc = (value: string) => new Date(`${value}T00:00:00.000Z`);

describe('legacy open item age groups', () => {
  it('uses the receivables day bounds on the earliest open instalment, else the due date', () => {
    const range = { gte: utc('2020-01-31'), lte: utc('2020-02-29') };
    expect(legacyOpenItemOverdueWhere('2020-03-31', 'DAYS_31_60').AND).toEqual([
      {
        OR: [
          { instalment_due_date: range },
          { instalment_due_date: null, due_date: range },
        ],
      },
    ]);
    expect(JSON.stringify(legacyOpenItemOverdueWhere('2020-03-31'))).toContain(
      '"lt":"2020-03-31T00:00:00.000Z"',
    );
  });

  it('keeps tenant scope in every read and reports empty groups as zero', async () => {
    const read = vi.fn(() => Promise.resolve([]));
    await expect(
      legacyOpenItemAging(read, { tenant_id: 't1' }, '2020-03-31'),
    ).resolves.toEqual({
      buckets: ['DAYS_1_30', 'DAYS_31_60', 'DAYS_61_90', 'DAYS_91_PLUS'].map(
        (bucket) => ({ bucket, count: 0, overdue_amount: '0.00' }),
      ),
    });
    expect(read.mock.calls).toHaveLength(4);
    for (const [where] of read.mock.calls as unknown as [
      Prisma.LegacyDocumentWhereInput,
    ][]) {
      expect(where.tenant_id).toBe('t1');
    }
  });

  it('sums only the past instalments of an instalment item, else the whole remaining amount', async () => {
    const rows = [
      {
        remaining_amount: new Prisma.Decimal('600.00'),
        payload_json: {
          instalments: [
            { due_date: '2020-03-01', remaining_amount: '300.00' },
            { due_date: '2020-04-30', remaining_amount: '300.00' },
          ],
        },
      },
      {
        remaining_amount: new Prisma.Decimal('450.00'),
        payload_json: {},
      },
    ];
    const { buckets } = await legacyOpenItemAging(
      () => Promise.resolve(rows),
      { tenant_id: 't1' },
      '2020-03-31',
    );
    expect(buckets[0]).toEqual({
      bucket: 'DAYS_1_30',
      count: 2,
      overdue_amount: '750.00',
    });
  });
});
