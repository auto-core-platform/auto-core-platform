import { CreditNoteStatus, InvoiceStatus, PaymentStatus } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { sumCustomerCredit } from './customer-credit.js';

function prismaWith(invoices: unknown[]) {
  const findMany = jest.fn().mockResolvedValue(invoices);
  return {
    findMany,
    prisma: { invoice: { findMany } } as unknown as PrismaService,
  };
}

describe('sumCustomerCredit', () => {
  it('sums overpayments after credit notes across invoices and ignores open invoices', async () => {
    const { prisma } = prismaWith([
      {
        total_gross: '161.40',
        credit_notes: [
          { status: CreditNoteStatus.FINALIZED, total_gross: '161.40' },
        ],
        payments: [{ status: PaymentStatus.SETTLED, amount: '161.40' }],
      },
      {
        total_gross: '100.00',
        credit_notes: [],
        payments: [{ status: PaymentStatus.SETTLED, amount: '40.00' }],
      },
    ]);

    await expect(sumCustomerCredit(prisma, 't1', 'c1')).resolves.toBe('161.40');
  });

  it('returns 0.00 without invoices and scopes the query to tenant and customer', async () => {
    const { prisma, findMany } = prismaWith([]);

    await expect(sumCustomerCredit(prisma, 't1', 'c1')).resolves.toBe('0.00');
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 't1',
          customer_id: 'c1',
          status: {
            notIn: [InvoiceStatus.DRAFT, InvoiceStatus.CANCELLED],
          },
        }),
      }),
    );
  });
});
