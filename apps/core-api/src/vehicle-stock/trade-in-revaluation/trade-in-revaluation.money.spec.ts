import { describe, expect, it, jest } from '@jest/globals';
import { Prisma } from '@prisma/client';
import { replaceTradeInPayment } from './trade-in-revaluation.money.js';

describe('replaceTradeInPayment', () => {
  it('AUT-4601: books nothing for a trade-in whose loan had left nothing to credit', async () => {
    const payment = {
      findFirst: jest.fn<() => Promise<null>>().mockResolvedValue(null),
      updateMany: jest.fn(),
      create: jest.fn(),
    };
    await replaceTradeInPayment(
      { payment } as unknown as Prisma.TransactionClient,
      {
        tenantId: 't1',
        invoiceId: 'i1',
        revaluationId: 'r1',
        userId: undefined,
        credit: new Prisma.Decimal(0),
      },
    );
    expect(payment.updateMany).not.toHaveBeenCalled();
    expect(payment.create).not.toHaveBeenCalled();
  });
});
