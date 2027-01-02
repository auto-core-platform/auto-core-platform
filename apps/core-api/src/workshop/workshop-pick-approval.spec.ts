import { describe, expect, it, vi } from 'vitest';
import { Prisma, WorkshopEstimateStatus } from '@prisma/client';
import { asFake } from '../invoices/invoice-fixtures.spec.support.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { loadPickApprovals } from './workshop-pick-approval.js';

function prismaWith(estimates: unknown[]) {
  const findMany = vi.fn().mockResolvedValue(estimates);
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

/** One labor line of 100.00 net, 120.00 gross at 20 %. */
const tasks = [
  {
    id: 'task-1',
    cost_bearer: 'CUSTOMER',
    line_items: [
      {
        id: 'line-1',
        type: 'LABOR',
        item_no: 'AW',
        description: 'Arbeit',
        quantity: new Prisma.Decimal(1),
        unit_price: new Prisma.Decimal(100),
        gross_unit_price: null,
        tax_rate: new Prisma.Decimal(20),
        part_execution_status: null,
        package_version_id: null,
        cost_bearer: null,
        customer_share_pct: null,
      },
    ],
  },
];

type Limits = {
  intake?: number;
  payer?: { limit: number | null; recordedAt?: Date };
};

function limited(
  id: string,
  { intake, payer }: Limits,
  ...statuses: WorkshopEstimateStatus[]
) {
  return {
    ...estimate(id, ...statuses),
    workshop_order: {
      approval_limit_cents: intake ?? null,
      payer_approval_date: payer ? new Date('2026-01-10') : null,
      payer_approval_limit_cents: payer?.limit ?? null,
      payer_approval_recorded_at: payer?.recordedAt ?? null,
    },
  };
}

function limitPrisma(estimates: ReturnType<typeof limited>[]) {
  const reads = {
    estimates: vi.fn().mockResolvedValue(estimates),
    orders: vi.fn(({ where }: { where: { id: { in: string[] } } }) =>
      Promise.resolve(where.id.in.map((id) => ({ id, tasks }))),
    ),
    // Pricing: an Austrian site without shop supplies or default revenue groups.
    site: vi.fn().mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
    finance: vi.fn().mockResolvedValue(null),
    revenueGroups: vi.fn().mockResolvedValue([]),
  };
  const prisma = {
    workshopEstimate: { findMany: reads.estimates },
    workshopOrder: { findMany: reads.orders },
    site: { findFirst: reads.site },
    financeSettings: { findFirst: reads.finance },
    revenueGroup: { findMany: reads.revenueGroups },
  } as unknown as PrismaService;
  const queryCount = () =>
    Object.values(reads).reduce((sum, fn) => sum + fn.mock.calls.length, 0);
  return { prisma, reads, queryCount };
}

describe('loadPickApprovals with approval limits (AUT-3875)', () => {
  const { DRAFT, SENT, DECLINED } = WorkshopEstimateStatus;

  it('does not restrict covered orders and keeps exceeded ones', async () => {
    const { prisma } = limitPrisma([
      limited('intake-covered', { intake: 20000 }, DRAFT),
      limited('intake-exceeded', { intake: 10000 }, DRAFT),
      limited('payer-covered', { payer: { limit: 20000 } }, SENT),
      limited('payer-exceeded', { payer: { limit: 10000 } }, SENT),
    ]);

    await expect(
      loadPickApprovals(prisma, 'tenant-1', 'site-1'),
    ).resolves.toEqual(
      new Map([
        ['intake-exceeded', 'WAITING'],
        ['payer-exceeded', 'WAITING'],
      ]),
    );
  });

  it('reads no lines for limits that cannot cover', async () => {
    const { prisma, reads } = limitPrisma([
      limited('intake-sent', { intake: 20000 }, SENT),
      limited('payer-without-limit', { payer: { limit: null } }, DRAFT),
      limited('payer-declined-later', { payer: { limit: 20000 } }, DECLINED),
    ]);

    await expect(
      loadPickApprovals(prisma, 'tenant-1', 'site-1'),
    ).resolves.toEqual(
      new Map([
        ['intake-sent', 'WAITING'],
        ['payer-without-limit', 'WAITING'],
        ['payer-declined-later', 'DECLINED'],
      ]),
    );
    expect(reads.orders).not.toHaveBeenCalled();
    expect(reads.site).not.toHaveBeenCalled();
  });

  it('ignores a withdrawn decision next to the active one (AUT-3892)', async () => {
    const rows = [
      {
        decided_at: new Date('2026-01-10T10:00:00.000Z'),
        revoked_at: new Date('2026-01-10T10:05:00.000Z'),
      },
      { decided_at: new Date('2026-01-10T09:00:00.000Z'), revoked_at: null },
    ];
    const order = limited(
      'redecided',
      {
        payer: {
          limit: 20000,
          recordedAt: new Date('2026-01-10T09:30:00.000Z'),
        },
      },
      DECLINED,
    );
    const { prisma, reads } = limitPrisma([]);
    // Answers like the database: only the rows the query's filter lets through.
    reads.estimates.mockImplementation(({ select }) => {
      const { where } = select.versions.select.approvals;
      const approvals = rows.filter(
        (row) => !where || row.revoked_at === where.revoked_at,
      );
      return Promise.resolve([
        { ...order, versions: [{ status: DECLINED, approvals }] },
      ]);
    });

    await expect(
      loadPickApprovals(prisma, 'tenant-1', 'site-1'),
    ).resolves.toEqual(new Map());
  });

  it('uses the same number of queries for 1 and 25 limited orders', async () => {
    const queriesFor = async (count: number) => {
      const { prisma, queryCount } = limitPrisma(
        Array.from({ length: count }, (_, i) =>
          limited(`order-${i}`, { intake: 20000 }, DRAFT),
        ),
      );
      await loadPickApprovals(prisma, 'tenant-1', 'site-1');
      return queryCount();
    };

    expect(await queriesFor(25)).toBe(await queriesFor(1));
  });
});
