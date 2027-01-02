import { describe, expect, it, vi } from 'vitest';
import { Prisma, WorkshopLineItemType } from '@prisma/client';
import { refreshSiteOverrunState } from './workshop-estimate-deviation-refresh.js';

const SCOPE = { tenantId: 'tenant-1', siteId: 'site-1' };

function order(id: string, unitPrice: string) {
  return {
    id,
    tasks: [
      {
        id: `t-${id}`,
        line_items: [
          {
            id: `l-${id}`,
            type: WorkshopLineItemType.LABOR,
            item_no: 'AW',
            description: 'Arbeit',
            quantity: new Prisma.Decimal('1'),
            unit_price: new Prisma.Decimal(unitPrice),
            part_execution_status: null,
            package_version_id: null,
          },
        ],
      },
    ],
  };
}

function stub(
  count: number,
  unitPrice: string,
  withRows: boolean,
  storedNewWork = false,
) {
  const ids = Array.from({ length: count }, (_, i) => i);
  const overrun = {
    findMany: vi.fn().mockResolvedValue(
      withRows
        ? ids.map((i) => ({
            id: `o${i}`,
            workshop_estimate_version_id: `v${i}`,
            total_over_threshold: false,
            new_work_lines: storedNewWork,
            notified_at: null,
            notified_amount_gross: null,
            customer_reaction: null,
            is_open: true,
            detected_total_gross: new Prisma.Decimal('192.00'),
          }))
        : [],
    ),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    createMany: vi.fn().mockResolvedValue({ count: count }),
  };
  const auditLog = { createMany: vi.fn() };
  const prisma = {
    workshopEstimateVersion: {
      findMany: vi.fn().mockResolvedValue(
        ids.map((i) => ({
          id: `v${i}`,
          snapshot: { totals: { total_gross: '192.00' }, lines: [] },
          estimate: { workshop_order_id: `order-${i}` },
        })),
      ),
    },
    site: { findFirst: vi.fn().mockResolvedValue(null) },
    workshopOrder: {
      findMany: vi
        .fn()
        .mockResolvedValue(ids.map((i) => order(`order-${i}`, unitPrice))),
    },
    financeSettings: { findFirst: vi.fn().mockResolvedValue(null) },
    revenueGroup: { findMany: vi.fn().mockResolvedValue([]) },
    workshopEstimateOverrun: overrun,
    auditLog,
    $transaction: vi.fn(async (cb: (tx: unknown) => unknown) =>
      cb({ workshopEstimateOverrun: overrun, auditLog }),
    ),
  };
  return prisma;
}

describe('refreshSiteOverrunState', () => {
  it('moves the stored state to what the order says now, whichever path wrote the lines', async () => {
    const prisma = stub(1, '400.00', true);
    await refreshSiteOverrunState(prisma as never, SCOPE);

    expect(prisma.workshopEstimateVersion.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: 'tenant-1' }),
      }),
    );
    expect(prisma.workshopEstimateOverrun.updateMany).toHaveBeenCalledWith({
      where: { id: 'o0', tenant_id: 'tenant-1', customer_reaction: null },
      data: expect.objectContaining({ total_over_threshold: true }),
    });
  });

  it('reads nothing else when the site has no open approved estimate', async () => {
    const prisma = stub(0, '400.00', false);
    await refreshSiteOverrunState(prisma as never, SCOPE);
    expect(prisma.workshopOrder.findMany).not.toHaveBeenCalled();
  });

  it.each([1, 50])(
    'needs the same number of reads for %i baselines and writes first detections in one batch',
    async (count) => {
      const prisma = stub(count, '400.00', false);
      prisma.workshopEstimateOverrun.findMany
        .mockResolvedValueOnce([])
        .mockImplementationOnce(async () =>
          Array.from({ length: count }, (_, i) => ({ id: `x${i}` })),
        );
      await refreshSiteOverrunState(prisma as never, SCOPE);

      expect(prisma.workshopEstimateVersion.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.workshopOrder.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.workshopEstimateOverrun.createMany).toHaveBeenCalledTimes(
        1,
      );
      expect(prisma.workshopEstimateOverrun.updateMany).not.toHaveBeenCalled();
      expect(prisma.workshopEstimateOverrun.createMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.arrayContaining([
            expect.objectContaining({
              tenant_id: 'tenant-1',
              total_over_threshold: true,
            }),
          ]),
          skipDuplicates: true,
        }),
      );
    },
  );

  it('writes nothing for rows whose stored state is already right', async () => {
    const prisma = stub(20, '160.00', true, true);
    await refreshSiteOverrunState(prisma as never, SCOPE);
    expect(prisma.workshopEstimateOverrun.updateMany).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('logs and carries on with the stored state when the refresh fails', async () => {
    const prisma = stub(1, '400.00', true);
    prisma.workshopEstimateVersion.findMany.mockRejectedValue(new Error('db'));
    await expect(
      refreshSiteOverrunState(prisma as never, SCOPE),
    ).resolves.toBeUndefined();
  });
});
