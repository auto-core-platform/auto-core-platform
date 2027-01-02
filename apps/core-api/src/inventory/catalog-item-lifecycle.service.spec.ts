import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { CatalogItemLifecycleService } from './catalog-item-lifecycle.service.js';

describe('CatalogItemLifecycleService.remove (AUT-3143)', () => {
  const serviceFailingWith = (error: unknown) =>
    new CatalogItemLifecycleService(
      {
        $transaction: vi.fn().mockRejectedValue(error),
      } as unknown as PrismaService,
      {
        getTenantId: vi.fn().mockResolvedValue('tenant-1'),
      } as unknown as TenantContextService,
      {} as AuditService,
    );

  it('WHEN a reference is written during the delete THEN it answers CATALOG_ITEM_IN_USE', async () => {
    await expect(
      serviceFailingWith({ code: 'P2003' }).remove('item-1'),
    ).rejects.toMatchObject({
      response: { code: 'CATALOG_ITEM_IN_USE' },
    });
  });

  it('WHEN the delete fails otherwise THEN the error is passed on', async () => {
    const error = new Error('offline');
    await expect(serviceFailingWith(error).remove('item-1')).rejects.toBe(error);
  });
});

describe('CatalogItemLifecycleService.describe (AUT-3143)', () => {
  const rows = (result: unknown[]) => ({
    findMany: vi.fn().mockResolvedValue(result),
  });

  it('WHEN parts were used, returned or released THEN only what is still held counts as reserved', async () => {
    const transferHolds = vi
      .fn()
      .mockResolvedValue({ _sum: { quantity: new Prisma.Decimal(2) } });
    const service = new CatalogItemLifecycleService(
      {
        catalogItem: {
          findFirst: vi.fn().mockResolvedValue({ deactivated_at: null }),
        },
        inventoryStock: {
          aggregate: vi
            .fn()
            .mockResolvedValue({ _sum: { quantity_on_hand: new Prisma.Decimal(9) } }),
        },
        partsReservation: rows([
          { quantity: 5, quantity_consumed: 0, quantity_returned: 3 },
          { quantity: 3, quantity_consumed: 1, quantity_returned: 0 },
        ]),
        salesOrderItemPick: rows([
          { quantity: 5, released_quantity: 1, consumed_quantity: 1 },
        ]),
        salesOrderItemReservation: {
          aggregate: vi
            .fn()
            .mockResolvedValue({ _sum: { quantity: new Prisma.Decimal(2) } }),
        },
        purchaseOrderItem: rows([]),
        stockTransferReservation: { aggregate: transferHolds },
      } as unknown as PrismaService,
      {
        getTenantId: vi.fn().mockResolvedValue('tenant-1'),
      } as unknown as TenantContextService,
      {} as AuditService,
    );

    await expect(service.describe('item-1')).resolves.toMatchObject({
      reserved: 11,
    });
    expect(transferHolds).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        catalog_item_id: 'item-1',
        released_at: null,
      },
      _sum: { quantity: true },
    });
  });
});
