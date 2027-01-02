import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import type { SiteContextService } from '../common/services/site-context.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { InventoryMovementSummaryService } from './inventory-movement-summary.service.js';

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

const ledgerRow = (type: string, quantity: number, createdAt: string) => ({
  item_id: 'item-1',
  quantity: new Prisma.Decimal(quantity),
  type,
  reference_id: null,
  movement_group_id: null,
  reversal_of_transaction_id: null,
  createdAt: new Date(createdAt),
});

const siteHistory = {
  last_issue_date: day('2021-03-14'),
  last_receipt_date: day('2020-11-02'),
  first_receipt_date: null,
};

const monthRow = (month: string, quantity: number) => ({
  month: day(`${month}-01`),
  quantity: new Prisma.Decimal(quantity),
});

describe('InventoryMovementSummaryService (AUT-4904)', () => {
  const prisma = {
    site: { findFirstOrThrow: vi.fn() },
    catalogItemSiteHistory: { findFirst: vi.fn() },
    catalogItemMonthlyHistory: { findMany: vi.fn() },
    inventoryTransaction: { findMany: vi.fn() },
  };
  const service = new InventoryMovementSummaryService(
    prisma as unknown as PrismaService,
    {
      getTenantId: vi.fn().mockResolvedValue('tenant-1'),
    } as unknown as TenantContextService,
    {
      getSiteId: vi.fn().mockResolvedValue('site-1'),
    } as unknown as SiteContextService,
  );

  beforeEach(() => {
    prisma.site.findFirstOrThrow.mockResolvedValue({
      timezone: 'Europe/Vienna',
    });
    prisma.catalogItemSiteHistory.findFirst.mockResolvedValue(null);
    prisma.catalogItemMonthlyHistory.findMany.mockResolvedValue([]);
    prisma.inventoryTransaction.findMany.mockReset().mockResolvedValue([
      ledgerRow('INITIAL_BALANCE', 10, '2026-11-01T08:00:00Z'),
      ledgerRow('PURCHASE_RECEIPT', 5, '2026-11-03T08:00:00Z'),
      ledgerRow('SALE_ISSUE', -4, '2026-11-10T08:00:00Z'),
      // 1 December in Vienna.
      ledgerRow('WORKSHOP_CONSUMPTION', -2, '2026-11-30T23:30:00Z'),
    ]);
  });

  it('returns nothing and leaves the ledger alone when both tables are empty', async () => {
    await expect(service.findForActiveSite('item-1')).resolves.toBeUndefined();
    expect(prisma.inventoryTransaction.findMany).not.toHaveBeenCalled();
  });

  it('works with taken-over dates only', async () => {
    prisma.catalogItemSiteHistory.findFirst.mockResolvedValue(siteHistory);

    await expect(service.findForActiveSite('item-1')).resolves.toEqual({
      last_issue: { acp: '2026-12-01', before_acp: '2021-03-14' },
      last_receipt: { acp: '2026-11-03', before_acp: '2020-11-02' },
      first_receipt: { acp: '2026-11-03', before_acp: null },
      months: [
        { month: '2026-12', acp: '2.000', before_acp: null },
        { month: '2026-11', acp: '4.000', before_acp: null },
      ],
    });
  });

  it('works with taken-over months only, newest first', async () => {
    prisma.catalogItemMonthlyHistory.findMany.mockResolvedValue([
      monthRow('2026-09', -3),
      monthRow('2026-11', 1.5),
      monthRow('2026-10', 0),
    ]);

    await expect(service.findForActiveSite('item-1')).resolves.toEqual({
      last_issue: { acp: '2026-12-01', before_acp: null },
      last_receipt: { acp: '2026-11-03', before_acp: null },
      first_receipt: { acp: '2026-11-03', before_acp: null },
      months: [
        { month: '2026-12', acp: '2.000', before_acp: null },
        { month: '2026-11', acp: '4.000', before_acp: '1.500' },
        { month: '2026-10', acp: '0.000', before_acp: '0.000' },
        { month: '2026-09', acp: '0.000', before_acp: '-3.000' },
      ],
    });
  });

  it('deducts undone issues and counter returns and leaves out a month that nets to zero', async () => {
    prisma.catalogItemSiteHistory.findFirst.mockResolvedValue(siteHistory);
    prisma.inventoryTransaction.findMany.mockResolvedValue([
      ledgerRow('WORKSHOP_CONSUMPTION', -2, '2026-10-05T08:00:00Z'),
      ledgerRow('WORKSHOP_CONSUMPTION', 2, '2026-10-06T08:00:00Z'),
      ledgerRow('SALE_ISSUE', -4, '2026-11-10T08:00:00Z'),
      ledgerRow('SALE_ISSUE', 1, '2026-11-11T08:00:00Z'),
      ledgerRow('ADJUSTMENT', -7, '2026-11-12T08:00:00Z'),
    ]);

    const summary = await service.findForActiveSite('item-1');

    expect(summary?.months).toEqual([
      { month: '2026-11', acp: '3.000', before_acp: null },
    ]);
  });

  it('shows taken-over figures of a part without any ACP booking', async () => {
    prisma.catalogItemSiteHistory.findFirst.mockResolvedValue(siteHistory);
    prisma.inventoryTransaction.findMany.mockResolvedValue([]);

    await expect(service.findForActiveSite('item-1')).resolves.toMatchObject({
      last_issue: { acp: null, before_acp: '2021-03-14' },
      months: [],
    });
  });

  it('reads only the active site of the tenant', async () => {
    prisma.catalogItemSiteHistory.findFirst.mockResolvedValue(siteHistory);

    await service.findForActiveSite('item-1');

    const scope = { tenant_id: 'tenant-1', site_id: 'site-1' };
    const historyWhere = { where: { ...scope, catalog_item_id: 'item-1' } };
    expect(prisma.catalogItemSiteHistory.findFirst).toHaveBeenCalledWith(
      expect.objectContaining(historyWhere),
    );
    expect(prisma.catalogItemMonthlyHistory.findMany).toHaveBeenCalledWith(
      expect.objectContaining(historyWhere),
    );
    expect(prisma.inventoryTransaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { ...scope, item_id: 'item-1' } }),
    );
  });
});
