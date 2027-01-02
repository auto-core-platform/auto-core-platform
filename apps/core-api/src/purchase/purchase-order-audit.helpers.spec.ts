import { beforeEach, describe, expect, it, vi } from 'vitest';
import { recordPurchaseCreateAudit } from './purchase-order-audit.helpers.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';

describe('recordPurchaseCreateAudit', () => {
  const tx = { auditLog: { createMany: vi.fn() } };

  beforeEach(() => vi.clearAllMocks());

  it('writes CREATE rows with the acting user and without nested lines', async () => {
    vi.spyOn(TenantContextStorage, 'getUser').mockReturnValue({
      userId: 'u1',
      tenantId: 't1',
      email: 'lead@example.test',
      role: 'ADMIN',
    });

    await recordPurchaseCreateAudit(tx as never, 'PurchaseOrder', [
      { id: 'po-1', order_number: 'PO-1', items: [{ id: 'l1' }] } as never,
    ]);

    const data = tx.auditLog.createMany.mock.calls[0][0].data;
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({
      tenant_id: 't1',
      entity_type: 'PurchaseOrder',
      entity_id: 'po-1',
      action: 'CREATE',
      actor_user_id: 'u1',
    });
    expect(data[0].after).toEqual({ id: 'po-1', order_number: 'PO-1' });
  });

  it('writes nothing without an authenticated user', async () => {
    vi.spyOn(TenantContextStorage, 'getUser').mockReturnValue(undefined);

    await recordPurchaseCreateAudit(tx as never, 'PurchaseOrderItem', [
      { id: 'l1' },
    ]);

    expect(tx.auditLog.createMany).not.toHaveBeenCalled();
  });
});
