import { describe, expect, it, vi } from 'vitest';
import { ReceivableContactService } from './receivable-contact.service.js';

describe('ReceivableContactService (AUT-4207)', () => {
  it('refuses a call note for an erased customer', async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'c1' }]),
      customer: { findFirst: vi.fn().mockResolvedValue({ id: 'c1' }) },
      auditLog: {
        findMany: vi.fn().mockResolvedValue([{ entity_id: 'c1' }]),
      },
      customerCollectionContact: { create: vi.fn() },
    };
    const service = new ReceivableContactService(
      {
        tenantMember: { findFirst: vi.fn().mockResolvedValue(null) },
        $transaction: (run: (client: typeof tx) => unknown) => run(tx),
      } as never,
      {
        getTenantId: vi.fn().mockResolvedValue('t1'),
        getAuthenticatedUser: () => ({ userId: 'u1' }),
      } as never,
    );

    await expect(
      service.record('c1', { outcome: 'REACHED', note: 'x' }),
    ).rejects.toMatchObject({ response: { code: 'CUSTOMER_ERASED' } });
    expect(tx.customerCollectionContact.create).not.toHaveBeenCalled();
  });
});
