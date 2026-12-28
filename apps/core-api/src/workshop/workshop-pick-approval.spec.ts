import { WorkshopEstimateStatus } from '@prisma/client';
import { asFake } from '../invoices/invoice-fixtures.spec.support.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { loadPickApprovals } from './workshop-pick-approval.js';

function prismaWith(estimates: unknown[]) {
  const findMany = jest.fn().mockResolvedValue(estimates);
  return {
    findMany,
    prisma: asFake<PrismaService>({
      workshopEstimate: asFake<PrismaService['workshopEstimate']>({
        findMany,
      }),
    }),
  };
}

const estimate = (id: string, ...statuses: WorkshopEstimateStatus[]) => ({
  workshop_order_id: id,
  workshop_order: {
    approval_limit_cents: null,
    payer_approval_date: null,
  },
  versions: statuses.map((status) => ({ status })),
});

describe('loadPickApprovals (AUT-3875)', () => {
  it('reads the newest version: declined blocks, anything else waits', async () => {
    const { prisma } = prismaWith([
      estimate('declined', WorkshopEstimateStatus.DECLINED),
      estimate('draft', WorkshopEstimateStatus.DRAFT),
      estimate('revised', WorkshopEstimateStatus.DRAFT, 'DECLINED'),
      estimate('expired', WorkshopEstimateStatus.EXPIRED),
      estimate('empty'),
    ]);

    await expect(
      loadPickApprovals(prisma, 'tenant-1', 'site-1'),
    ).resolves.toEqual(
      new Map([
        ['declined', 'DECLINED'],
        ['draft', 'WAITING'],
        ['revised', 'WAITING'],
        ['expired', 'WAITING'],
      ]),
    );
  });

  it('reads only live, never approved estimates of the tenant and site', async () => {
    const { prisma, findMany } = prismaWith([]);

    await loadPickApprovals(prisma, 'tenant-1', 'site-1', 'order-1');

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          site_id: 'site-1',
          workshop_order_id: 'order-1',
          workshop_order: {
            status: { in: ['SCHEDULED', 'INTAKE', 'IN_PROGRESS'] },
          },
          versions: { none: { tenant_id: 'tenant-1', status: 'APPROVED' } },
        },
      }),
    );
  });
});
