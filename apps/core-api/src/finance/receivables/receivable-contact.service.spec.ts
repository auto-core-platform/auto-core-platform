import { ReceivableContactService } from './receivable-contact.service.js';

describe('ReceivableContactService (AUT-4207)', () => {
  it('refuses a call note for an erased customer', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'c1' }]),
      customer: { findFirst: jest.fn().mockResolvedValue({ id: 'c1' }) },
      auditLog: {
        findMany: jest.fn().mockResolvedValue([{ entity_id: 'c1' }]),
      },
      customerCollectionContact: { create: jest.fn() },
    };
    const service = new ReceivableContactService(
      {
        tenantMember: { findFirst: jest.fn().mockResolvedValue(null) },
        $transaction: (run: (client: typeof tx) => unknown) => run(tx),
      } as never,
      {
        getTenantId: jest.fn().mockResolvedValue('t1'),
        getAuthenticatedUser: () => ({ userId: 'u1' }),
      } as never,
    );

    await expect(
      service.record('c1', { outcome: 'REACHED', note: 'x' }),
    ).rejects.toMatchObject({ response: { code: 'CUSTOMER_ERASED' } });
    expect(tx.customerCollectionContact.create).not.toHaveBeenCalled();
  });
});
