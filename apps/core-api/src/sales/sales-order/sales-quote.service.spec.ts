import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { SalesQuoteService } from './sales-quote.service.js';

describe('SalesQuoteService.convert with a blocked invoice recipient (AUT-3370)', () => {
  it('WHEN the stored recipient takes no orders THEN the quote stays a quote', async () => {
    const transaction = jest.fn();
    const prisma = {
      salesOrder: {
        findFirst: jest.fn<() => Promise<object>>().mockResolvedValue({
          status: 'QUOTE',
          quote_valid_until: null,
          customer_id: 'customer-1',
          bill_to_customer_id: 'payer-1',
        }),
      },
      customer: {
        findFirst: jest.fn((args: { where: { id: string } }) =>
          Promise.resolve({
            id: args.where.id,
            block_level: args.where.id === 'payer-1' ? 'ALL' : 'NONE',
            block_reason: null,
            company_name: 'Synthetic Leasing GmbH',
          }),
        ),
      },
      $transaction: transaction,
    };
    const service = new SalesQuoteService(
      prisma as never,
      {
        getTenantId: () => Promise.resolve('tenant-1'),
        getAuthenticatedUser: () => ({ role: 'SALES', userId: 'u' }),
      } as never,
      { listAuthorizedSiteIds: () => Promise.resolve(['site-1']) } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const error = await service.convert('quote-1', {}).catch((e: unknown) => e);

    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: 'CUSTOMER_PAYER_BLOCKED_ORDERS',
    });
    expect(transaction).not.toHaveBeenCalled();
  });
});
