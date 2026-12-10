import { Prisma, WorkshopLineItemType } from '@prisma/client';
import { refreshSiteOverrunState } from './workshop-estimate-deviation-refresh.js';

const SCOPE = { tenantId: 'tenant-1', siteId: 'site-1' };

function stub(order: unknown) {
  const overrun = {
    findFirst: jest.fn().mockResolvedValue({
      id: 'o1',
      total_over_threshold: false,
      new_work_lines: false,
      detected_total_gross: new Prisma.Decimal('192.00'),
    }),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    createMany: jest.fn().mockResolvedValue({ count: 0 }),
  };
  const prisma = {
    workshopEstimateVersion: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'v1',
          snapshot: { totals: { total_gross: '192.00' }, lines: [] },
          estimate: { workshop_order_id: 'order-1' },
        },
      ]),
    },
    workshopOrder: { findMany: jest.fn().mockResolvedValue([order]) },
    financeSettings: { findFirst: jest.fn().mockResolvedValue(null) },
    workshopEstimateOverrun: overrun,
    $transaction: jest.fn(async (cb: (tx: unknown) => unknown) =>
      cb({ workshopEstimateOverrun: overrun, auditLog: { create: jest.fn() } }),
    ),
  };
  return prisma;
}

describe('refreshSiteOverrunState', () => {
  it('moves the stored state to what the order says now, whichever path wrote the lines', async () => {
    const prisma = stub({
      id: 'order-1',
      tasks: [
        {
          id: 't1',
          line_items: [
            {
              id: 'l1',
              type: WorkshopLineItemType.LABOR,
              item_no: 'AW',
              description: 'Arbeit',
              quantity: new Prisma.Decimal('1'),
              unit_price: new Prisma.Decimal('400.00'),
              part_execution_status: null,
              package_version_id: null,
            },
          ],
        },
      ],
    });
    await refreshSiteOverrunState(prisma as never, SCOPE);

    expect(prisma.workshopEstimateVersion.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: 'tenant-1' }),
      }),
    );
    expect(prisma.workshopEstimateOverrun.updateMany).toHaveBeenCalledWith({
      where: { id: 'o1', tenant_id: 'tenant-1' },
      data: expect.objectContaining({ total_over_threshold: true }),
    });
  });

  it('reads nothing else when the site has no open approved estimate', async () => {
    const prisma = stub(null);
    prisma.workshopEstimateVersion.findMany.mockResolvedValue([]);
    await refreshSiteOverrunState(prisma as never, SCOPE);
    expect(prisma.workshopOrder.findMany).not.toHaveBeenCalled();
  });
});
