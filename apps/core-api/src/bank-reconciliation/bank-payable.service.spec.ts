import type { Prisma } from '@prisma/client';
import { BankPayableService } from './bank-payable.service.js';

describe('BankPayableService.debitsWithSuggestion', () => {
  const failingDb = {
    purchaseInvoice: {
      findMany: () => {
        throw new Error('no query expected');
      },
    },
  } as unknown as Prisma.TransactionClient;

  it('queries nothing when an import holds no debits', async () => {
    const service = new BankPayableService();
    await expect(
      service.debitsWithSuggestion(failingDb, 'tenant', [null, null]),
    ).resolves.toEqual(new Set());
    await expect(
      service.debitsWithSuggestion(failingDb, 'tenant', []),
    ).resolves.toEqual(new Set());
  });
});
