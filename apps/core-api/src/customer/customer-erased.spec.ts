import { describe, expect, it, vi } from 'vitest';
import { PendingActionExecutorService } from '../pending-action-executor/pending-action-executor.service.js';
import { CustomerAdvertisingBlockService } from '../customer-consent/customer-advertising-block.service.js';
import { applyCustomerUpdateProposal } from './customer-propose.js';

/** AUT-4698: AI agent and consent writes refuse an erased record with the shared code. */
const auditLog = {
  findMany: vi.fn().mockResolvedValue([{ entity_id: 'c-1' }]),
};
const refusal = { response: { code: 'CUSTOMER_ERASED' } };

function prismaMock() {
  const customer = {
    findFirst: vi
      .fn()
      .mockResolvedValue({ id: 'c-1', email: null, custom_fields: {} }),
    update: vi.fn(),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
  };
  const tables = {
    auditLog,
    customer,
    $queryRaw: vi.fn().mockResolvedValue([]),
  };
  return {
    ...tables,
    $transaction: vi.fn((fn: (tx: typeof tables) => unknown) => fn(tables)),
  };
}

const tenantContext = {
  getTenantId: () => Promise.resolve('t-1'),
  getAuthenticatedUser: () => null,
};

describe('writes to an erased customer (AUT-4698)', () => {
  it('refuses an approved AI agent update proposal', async () => {
    const prisma = prismaMock();

    // The proposal id must be one of the erased ones for the guard to answer.
    auditLog.findMany.mockResolvedValueOnce([
      { entity_id: '00000000-0000-4000-8000-000000000001' },
    ]);

    await expect(
      applyCustomerUpdateProposal({ prisma, tenantId: 't-1' } as never, {
        action: 'customer.update',
        idempotency_key: 'aut4698-update-1',
        customer_id: '00000000-0000-4000-8000-000000000001',
        reason: 'Customer data change',
        changes: { email: 'a@example.com' },
        before_digest: 'x',
        duplicate_check: { digest: 'y', candidate_ids: [] },
      }),
    ).rejects.toMatchObject(refusal);
    expect(prisma.customer.update).not.toHaveBeenCalled();
  });

  it('refuses the flat AI agent update payload', async () => {
    const prisma = prismaMock();
    const unused = {} as never;
    const service = new PendingActionExecutorService(
      prisma as never,
      tenantContext as never,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
    );

    await expect(
      service
        .resolve('customer.update')
        .execute({ customer_id: 'c-1', email: 'a@example.com' }),
    ).rejects.toMatchObject(refusal);
    expect(prisma.customer.updateMany).not.toHaveBeenCalled();
  });

  it('refuses an advertising block', async () => {
    const prisma = prismaMock();
    const service = new CustomerAdvertisingBlockService(
      prisma as never,
      tenantContext as never,
      {} as never,
    );

    await expect(service.setAdvertisingBlock('c-1')).rejects.toMatchObject(
      refusal,
    );
    // Only the row lock ran, which the refusal rolls back.
    expect(prisma.customer.updateMany).toHaveBeenCalledTimes(1);
  });
});
