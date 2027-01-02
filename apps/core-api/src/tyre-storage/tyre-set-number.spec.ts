import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { allocateTyreSetNumber, formatTyreSetNumber } from './tyre-set-number.js';

describe('tyre set number', () => {
  it('formats TS-NNNNNN with six digits', () => {
    expect(formatTyreSetNumber(1)).toBe('TS-000001');
    expect(formatTyreSetNumber(42)).toBe('TS-000042');
    expect(formatTyreSetNumber(1234567)).toBe('TS-1234567');
  });

  it('allocates from the tenant counter with an atomic increment', async () => {
    const upsert = vi.fn().mockResolvedValue({ current: 7 });
    const tx = { tyreSetSequence: { upsert } } as unknown as Prisma.TransactionClient;
    await expect(allocateTyreSetNumber(tx, 't1')).resolves.toBe('TS-000007');
    expect(upsert).toHaveBeenCalledWith({
      where: { tenant_id: 't1' },
      update: { current: { increment: 1 } },
      create: { tenant_id: 't1', current: 1 },
    });
  });
});
