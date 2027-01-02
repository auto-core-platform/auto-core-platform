import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { MechanicTechMcpAccessService } from './mechanic-tech-mcp-access.service.js';

const TASK = '00000000-0000-4000-8000-000000000001';
const ORDER = '00000000-0000-4000-8000-000000000002';

function build(
  role: string,
  employee: { id: string } | null = { id: 'mech-1' },
) {
  const prisma = {
    employee: { findFirst: vi.fn().mockResolvedValue(employee) },
    workshopTask: {
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
  };
  const tenantContext = {
    getAuthenticatedUser: () => ({
      userId: 'u1',
      email: 'tech@example.com',
      tenantId: 't1',
      role,
    }),
    getTenantId: vi.fn().mockResolvedValue('t1'),
  };
  const siteAccess = { memberSiteIds: vi.fn().mockResolvedValue(['site-1']) };
  const permissions = {
    resolveUser: vi.fn().mockResolvedValue({
      role,
      permissions: new Set(role === 'TECH' ? ['mechanic.queue.read'] : []),
    }),
  };
  const service = new MechanicTechMcpAccessService(
    prisma as never,
    tenantContext as never,
    siteAccess as never,
    permissions as never,
  );
  return { service, prisma };
}

const task = (over: Record<string, unknown> = {}) => ({
  id: TASK,
  mechanic_id: 'mech-1',
  bay_id: null,
  workshop_order: { mechanic_id: null, bay_id: null, site_id: 'site-1' },
  ...over,
});

describe('MechanicTechMcpAccessService', () => {
  it('accepts a finding for an assigned task at a member site', async () => {
    const { service, prisma } = build('TECH');
    prisma.workshopTask.findFirst.mockResolvedValue(task());
    await expect(
      service.assertFindingTarget({
        workshop_order_id: ORDER,
        workshop_task_id: TASK,
      }),
    ).resolves.toBeUndefined();
  });

  it('accepts a task that inherits the assignment from its order', async () => {
    const { service, prisma } = build('TECH');
    prisma.workshopTask.findFirst.mockResolvedValue(
      task({
        mechanic_id: null,
        workshop_order: {
          mechanic_id: 'mech-1',
          bay_id: null,
          site_id: 'site-1',
        },
      }),
    );
    await expect(
      service.assertFindingTarget({
        workshop_order_id: ORDER,
        workshop_task_id: TASK,
      }),
    ).resolves.toBeUndefined();
  });

  it.each([
    ['assigned to another mechanic', task({ mechanic_id: 'mech-2' })],
    [
      'at a foreign site',
      task({
        workshop_order: { mechanic_id: null, bay_id: null, site_id: 'site-9' },
      }),
    ],
    ['unknown', null],
  ])('answers 404 for a task that is %s', async (_label, row) => {
    const { service, prisma } = build('TECH');
    prisma.workshopTask.findFirst.mockResolvedValue(row);
    await expect(
      service.assertFindingTarget({
        workshop_order_id: ORDER,
        workshop_task_id: TASK,
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('answers 404 when the TECH member has no mechanic profile', async () => {
    const { service } = build('TECH', null);
    await expect(
      service.assertFindingTarget({
        workshop_order_id: ORDER,
        workshop_task_id: TASK,
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('does not check other roles', async () => {
    const { service, prisma } = build('SALES');
    await service.assertFindingTarget({
      workshop_order_id: ORDER,
      workshop_task_id: TASK,
    });
    expect(await service.isMechanicScoped()).toBe(false);
    expect(prisma.workshopTask.findFirst).not.toHaveBeenCalled();
  });

  it('lists only the own tasks at member sites, without customer, vehicle or price data', async () => {
    const { service, prisma } = build('TECH');
    prisma.workshopTask.findMany.mockResolvedValue([
      {
        id: TASK,
        workshop_order_id: ORDER,
        title: 'Brakes',
        status: 'OPEN',
        line_items_version: 2,
      },
    ]);
    prisma.workshopTask.count.mockResolvedValue(1);

    const result = await service.listOwnTasks({ page: 1, pageSize: 20 });

    const args = prisma.workshopTask.findMany.mock.calls[0][0];
    expect(args.where).toEqual({
      tenant_id: 't1',
      workshop_order: { site_id: { in: ['site-1'] } },
      OR: [
        { mechanic_id: 'mech-1' },
        { mechanic_id: null, workshop_order: { mechanic_id: 'mech-1' } },
      ],
    });
    expect(Object.keys(args.select).sort()).toEqual([
      'id',
      'line_items_version',
      'status',
      'title',
      'workshop_order_id',
    ]);
    expect(result).toEqual({
      data: [
        {
          id: TASK,
          workshop_order_id: ORDER,
          title: 'Brakes',
          status: 'OPEN',
          line_items_version: 2,
          line_items: [],
        },
      ],
      meta: { total: 1, page: 1, page_size: 20 },
    });
    expect(JSON.stringify(result)).not.toMatch(
      /phone|email|address|customer|unit_price/i,
    );
  });

  it('returns an empty page when nothing is assigned', async () => {
    const { service } = build('TECH');
    expect(await service.listOwnTasks({ page: 1, pageSize: 20 })).toEqual({
      data: [],
      meta: { total: 0, page: 1, page_size: 20 },
    });
  });
});
