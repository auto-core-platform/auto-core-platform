import { UnprocessableEntityException } from '@nestjs/common';
import { DunningBlockService } from './dunning-block.service.js';

describe('DunningBlockService', () => {
  const service = new DunningBlockService(
    { $transaction: jest.fn() } as never,
    { getTenantId: jest.fn().mockResolvedValue('tenant-1') } as never,
    { recordTenantMutation: jest.fn() } as never,
  );

  it.each([{}, { reason: null }, { blockUntil: '2099-01-01' }])(
    'rejects a block without reason (%j) with 422',
    async (dto) => {
      await expect(service.setInvoiceBlock('i', dto)).rejects.toBeInstanceOf(
        UnprocessableEntityException,
      );
      await expect(service.setCustomerBlock('c', dto)).rejects.toBeInstanceOf(
        UnprocessableEntityException,
      );
    },
  );
});
