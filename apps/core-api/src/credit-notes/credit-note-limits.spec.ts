import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { assertCreditLeavesWriteOff } from './credit-note-limits.js';

const dec = (value: string) => new Prisma.Decimal(value);

/** A 600.00 bad debt on 1200.00 mixed-rate invoice, less what came in on it. */
function check(badDebt: string | null) {
  const tx = {
    invoiceWriteOff: {
      aggregate: vi.fn().mockResolvedValue({
        _sum: { amount: badDebt === null ? null : dec(badDebt) },
      }),
    },
    creditNote: {
      aggregate: vi.fn().mockResolvedValue({ _sum: {} }),
    },
  };
  return assertCreditLeavesWriteOff(tx as never, {
    tenantId: 't1',
    invoice: { id: 'inv-1', total_gross: dec('1200.00') },
    creditGross: dec('600.00'),
  });
}

describe('assertCreditLeavesWriteOff (AUT-4237)', () => {
  it('refuses any credit note while a bad debt stands, also within the gross total', async () => {
    await expect(check('600.00')).rejects.toMatchObject({
      response: { code: 'CREDIT_BLOCKED_BY_BAD_DEBT' },
    });
  });

  it.each([[null], ['0.00']])(
    'allows it without a standing bad debt (%s)',
    async (badDebt) => {
      await expect(check(badDebt)).resolves.toBeUndefined();
    },
  );
});
