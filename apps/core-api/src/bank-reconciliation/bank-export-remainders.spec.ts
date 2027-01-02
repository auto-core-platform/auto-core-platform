import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { loadTransferRemainders } from './bank-export-remainders.js';

const decimal = (value: number) => new Prisma.Decimal(value);

async function remainderOf(
  settled: number[],
  activeFiling: boolean,
): Promise<string> {
  const payment = {
    findMany: vi.fn(async () =>
      settled.map((amount) => ({
        bank_transaction_id: 'tx-1',
        amount: decimal(amount),
      })),
    ),
  };
  const bankLegacyFiling = {
    findMany: vi.fn(async () =>
      activeFiling ? [{ bank_transaction_id: 'tx-1' }] : [],
    ),
  };
  const lookup = await loadTransferRemainders(
    { payment, bankLegacyFiling } as never,
    'tenant-1',
    [{ id: 'tx-1', amount: decimal(450) }],
  );
  expect(bankLegacyFiling.findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: {
        tenant_id: 'tenant-1',
        bank_transaction_id: { in: ['tx-1'] },
        reversed_at: null,
      },
    }),
  );
  return lookup('tx-1');
}

describe('loadTransferRemainders', () => {
  it.each([
    ['an open credit', [], false, '450.00'],
    ['a partly booked credit', [100, 50], false, '300.00'],
    ['a credit booked to an invoice', [450], false, '0.00'],
    ['a credit filed as legacy item', [], true, '0.00'],
  ])('reports %s', async (_case, settled, filed, expected) => {
    await expect(remainderOf(settled, filed)).resolves.toBe(expected);
  });
});
