import { Prisma } from '@prisma/client';
import { describe, expect, it, jest } from '@jest/globals';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { addDays, viennaToday } from './receivables-bucket.js';
import { filterByFlag, loadReceivableFlags } from './receivables-flag.js';
import type { OpenBalance } from './receivables-items.js';
import { sumOutstandingOf } from './receivables-queries.js';

const today = viennaToday();

const state = (invoiceId: string, days: number | null) => ({
  invoice_id: invoiceId,
  blocked: true,
  block_reason: 'COMPLAINT',
  block_note: null,
  block_until: days === null ? null : new Date(addDays(today, days)),
});

const findMany = jest
  .fn<(args: unknown) => Promise<unknown[]>>()
  .mockResolvedValue([
    state('open', null),
    state('today', 0),
    state('old', -1),
  ]);
const prisma = {
  invoiceDunningState: { findMany },
} as unknown as PrismaService;

describe('receivable marks (AUT-4209)', () => {
  it('reads the marks of the tenant and drops those past their end date', async () => {
    const flags = await loadReceivableFlags(prisma, 't1', today);
    expect([...flags.keys()]).toEqual(['open', 'today']);
    expect(findMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ tenant_id: 't1' }),
    });
  });

  it('narrows to the marked balances only with the filter', async () => {
    const balances = [{ id: 'open' }, { id: 'other' }];
    await expect(
      filterByFlag(prisma, 't1', balances, undefined, today),
    ).resolves.toBe(balances);
    await expect(
      filterByFlag(prisma, 't1', balances, 'COMPLAINT', today),
    ).resolves.toEqual([{ id: 'open' }]);
  });

  it('sums the marked EUR items and leaves out credit rows and other currencies', () => {
    const item = (id: string, amount: number, currency = 'EUR') =>
      ({
        id,
        currency,
        outstanding: new Prisma.Decimal(Math.max(amount, 0)),
        signedBalance: new Prisma.Decimal(amount),
      }) as OpenBalance;
    const sum = sumOutstandingOf(
      [item('a', 10), item('b', 5, 'CHF'), item('c', -3), item('d', 7)],
      new Set(['a', 'b', 'c']),
    );
    expect(sum.toFixed(2)).toBe('10.00');
  });
});
