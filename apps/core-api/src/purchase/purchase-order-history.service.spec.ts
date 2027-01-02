import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { PurchaseOrderHistoryService } from './purchase-order-history.service.js';

function auditRow(id: string, at: string, over: Record<string, unknown> = {}) {
  return {
    id,
    entity_type: 'PurchaseOrderItem',
    entity_id: 'line-1',
    action: 'UPDATE',
    actor_user_id: 'u1',
    actor_type: 'USER',
    occurred_at: new Date(at),
    before: null,
    after: null,
    diff: { quantity: { before: '8.000', after: '53.000' } },
    ...over,
  };
}

describe('PurchaseOrderHistoryService', () => {
  const prisma = {
    purchaseOrder: { findFirst: vi.fn() },
    auditLog: { findMany: vi.fn() },
    catalogItem: { findMany: vi.fn() },
    tenantMember: { findMany: vi.fn() },
  };
  const tenantContext = { getTenantId: vi.fn() };
  const siteContext = { getSiteId: vi.fn() };
  const service = new PurchaseOrderHistoryService(
    prisma as never,
    tenantContext as never,
    siteContext as never,
  );

  beforeEach(() => {
    vi.resetAllMocks();
    tenantContext.getTenantId.mockResolvedValue('t1');
    siteContext.getSiteId.mockResolvedValue('s1');
    prisma.tenantMember.findMany.mockResolvedValue([
      {
        user: {
          id: 'u1',
          firebaseUid: null,
          email: 'lead@example.test',
          firstName: null,
          lastName: null,
        },
      },
    ]);
    prisma.catalogItem.findMany.mockResolvedValue([
      { id: 'cat-1', sku: 'OF-1', name: 'Ölfilter' },
    ]);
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

  it('reads tenant-scoped rows newest first for the order, its lines and removed lines', async () => {
    prisma.purchaseOrder.findFirst.mockResolvedValue({
      items: [{ id: 'line-1', catalog_item_id: 'cat-1' }],
    });
    prisma.auditLog.findMany
      .mockResolvedValueOnce([{ entity_id: 'line-gone' }])
      .mockResolvedValueOnce([auditRow('a2', '2026-12-06T09:00:00.000Z')]);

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
        orderBy: [{ occurred_at: 'desc' }, { id: 'desc' }],
      }),
    );
    expect(prisma.catalogItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 't1', id: { in: ['cat-1'] } },
      }),
    );
    expect(result.nextCursor).toBeNull();
    expect(result.data).toMatchObject([
      {
        type: 'QUANTITY_CHANGED',
        from: '8',
        to: '53',
        itemLabel: 'OF-1 · Ölfilter',
      },
    ]);
  });

  it('keeps reading past rows without events and returns a cursor when the page is full', async () => {
    prisma.purchaseOrder.findFirst.mockResolvedValue({
      items: [{ id: 'line-1', catalog_item_id: 'cat-1' }],
    });
    const full = (prefix: string, diff: unknown) =>
      Array.from({ length: 200 }, (_, i) =>
        auditRow(`${prefix}${i}`, '2026-12-06T09:00:00.000Z', { diff }),
      );
    prisma.auditLog.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(
        full('inv', { quantity_invoiced: { before: '0', after: '1' } }),
      )
      .mockResolvedValueOnce(
        full('chg', { quantity: { before: '1', after: '2' } }),
      );

    const result = await service.getHistory('po-1');

    expect(prisma.auditLog.findMany).toHaveBeenCalledTimes(3);
    expect(result.data).toHaveLength(200);
    expect(result.nextCursor).toEqual(expect.any(String));

    prisma.auditLog.findMany.mockReset().mockResolvedValue([]);
    await service.getHistory('po-1', result.nextCursor ?? undefined);
    const secondQuery = prisma.auditLog.findMany.mock.calls.at(-1)?.[0] as {
      where: { AND: unknown[] };
    };
    expect(secondQuery.where.AND).toHaveLength(2);
  });
});
