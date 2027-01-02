import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import type { AuditService } from '../audit/audit.service.js';
import { closeOtherDrafts } from './vehicle-sale-close-others.js';

const sold = {
  tenantId: 'tenant-1',
  siteIds: ['site-1'],
  vehicleId: 'vehicle-1',
  saleId: 'sold',
  saleNumber: 'VS-1',
  actorUserId: undefined,
  source: 'API' as const,
};

describe('closeOtherDrafts', () => {
  it('leaves a draft with an open down payment invoice for a person to cancel', async () => {
    const updateMany = vi.fn();
    const recordTenantMutation = vi.fn();
    const tx = {
      vehicleSale: {
        findMany: vi
          .fn<() => Promise<unknown>>()
          .mockResolvedValue([
            { id: 'other', site_id: 'site-1', trade_in_purchase_id: null },
          ]),
        updateMany,
      },
      invoiceDownPayment: {
        count: vi.fn<() => Promise<number>>().mockResolvedValue(1),
      },
    } as unknown as Prisma.TransactionClient;

    await closeOtherDrafts(
      tx,
      { recordTenantMutation } as unknown as AuditService,
      sold,
    );

    expect(updateMany).not.toHaveBeenCalled();
    expect(recordTenantMutation).not.toHaveBeenCalled();
  });

  it('leaves a draft whose trade-in is already received', async () => {
    const updateMany = vi.fn();
    const deleteMany = vi.fn();
    const tx = {
      vehicleSale: {
        findMany: vi
          .fn<() => Promise<unknown>>()
          .mockResolvedValue([
            { id: 'other', site_id: 'site-1', trade_in_purchase_id: 'trade' },
          ]),
        updateMany,
      },
      invoiceDownPayment: {
        count: vi.fn<() => Promise<number>>().mockResolvedValue(0),
      },
      vehiclePurchase: {
        count: vi.fn<() => Promise<number>>().mockResolvedValue(1),
        deleteMany,
      },
    } as unknown as Prisma.TransactionClient;

    await closeOtherDrafts(tx, {} as AuditService, sold);

    expect(updateMany).not.toHaveBeenCalled();
    expect(deleteMany).not.toHaveBeenCalled();
  });
});
