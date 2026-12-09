import { NotFoundException } from '@nestjs/common';
import { PurchaseOrderHistoryService } from './purchase-order-history.service.js';

describe('PurchaseOrderHistoryService', () => {
  const prisma = {
    purchaseOrder: { findFirst: jest.fn() },
    auditLog: { findMany: jest.fn() },
    catalogItem: { findMany: jest.fn() },
  };
  const tenantContext = { getTenantId: jest.fn().mockResolvedValue('t1') };
  const siteContext = { getSiteId: jest.fn().mockResolvedValue('s1') };
  const service = new PurchaseOrderHistoryService(
    prisma as never,
    tenantContext as never,
    siteContext as never,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    tenantContext.getTenantId.mockResolvedValue('t1');
    siteContext.getSiteId.mockResolvedValue('s1');
  });

  it('throws NotFound for an order outside tenant or site scope', async () => {
    prisma.purchaseOrder.findFirst.mockResolvedValue(null);

    await expect(service.getHistory('po-x')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.purchaseOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'po-x', tenant_id: 't1', site_id: 's1' },
      }),
    );
    expect(prisma.auditLog.findMany).not.toHaveBeenCalled();
  });

  it('reads tenant-scoped audit rows of the order and of current and removed lines', async () => {
    prisma.purchaseOrder.findFirst.mockResolvedValue({
      items: [{ id: 'line-1', catalog_item_id: 'cat-1' }],
    });
    prisma.auditLog.findMany
      .mockResolvedValueOnce([{ entity_id: 'line-gone' }])
      .mockResolvedValueOnce([
        {
          id: 'a1',
          entity_type: 'PurchaseOrder',
          entity_id: 'po-1',
          action: 'CREATE',
          actor_user_id: 'u1',
          actor_email: 'lead@example.test',
          actor_type: 'USER',
          occurred_at: new Date('2026-12-06T08:00:00.000Z'),
          before: null,
          after: {},
          diff: null,
        },
        {
          id: 'a2',
          entity_type: 'PurchaseOrderItem',
          entity_id: 'line-1',
          action: 'UPDATE',
          actor_user_id: 'u1',
          actor_email: 'lead@example.test',
          actor_type: 'USER',
          occurred_at: new Date('2026-12-06T09:00:00.000Z'),
          before: null,
          after: null,
          diff: { quantity: { before: '8.000', after: '53.000' } },
        },
      ]);
    prisma.catalogItem.findMany.mockResolvedValue([
      { id: 'cat-1', sku: 'OF-1', name: 'Ölfilter' },
    ]);

    const result = await service.getHistory('po-1');

    expect(prisma.auditLog.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 't1',
          OR: [
            { entity_type: 'PurchaseOrder', entity_id: 'po-1' },
            {
              entity_type: 'PurchaseOrderItem',
              entity_id: { in: ['line-1', 'line-gone'] },
            },
          ],
        },
      }),
    );
    expect(prisma.catalogItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 't1', id: { in: ['cat-1'] } },
      }),
    );
    expect(result.data).toMatchObject([
      { type: 'ORDER_CREATED' },
      {
        type: 'QUANTITY_CHANGED',
        from: '8',
        to: '53',
        itemLabel: 'OF-1 · Ölfilter',
      },
    ]);
  });
});
