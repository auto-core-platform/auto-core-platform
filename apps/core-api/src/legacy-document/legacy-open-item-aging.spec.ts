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

  it('keeps tenant scope in every aggregate and reports empty groups as zero', async () => {
    const aggregate = jest.fn((where: Prisma.LegacyDocumentWhereInput) =>
      Promise.resolve({
        _sum: { remaining_amount: null },
        _count: { _all: where.tenant_id === 't1' ? 0 : 1 },
      }),
    );
    await expect(
      legacyOpenItemAging(aggregate, { tenant_id: 't1' }, '2020-03-31'),
    ).resolves.toEqual({
      overdue_amount: '0.00',
      buckets: ['DAYS_1_30', 'DAYS_31_60', 'DAYS_61_90', 'DAYS_91_PLUS'].map(
        (bucket) => ({ bucket, count: 0, remaining_amount: '0.00' }),
      ),
    });
    expect(aggregate).toHaveBeenCalledTimes(5);
  });
});
