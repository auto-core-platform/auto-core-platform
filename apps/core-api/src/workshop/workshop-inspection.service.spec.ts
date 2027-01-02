import { describe, expect, it, vi } from 'vitest';
import { WorkshopInspectionService } from './workshop-inspection.service.js';

describe('WorkshopInspectionService', () => {
  const buildRoleGuardedService = (role: string) => {
    const prisma = {
      workshopInspection: { findFirst: vi.fn() },
    } as any;
    const tenantContext = {
      getTenantId: vi.fn().mockResolvedValue('tenant-1'),
      getAuthenticatedUser: vi
        .fn()
        .mockReturnValue({ role, tenantId: 'tenant-1', userId: 'user-1' }),
    } as any;
    const service = new WorkshopInspectionService(prisma, tenantContext, {
      getSiteId: vi.fn().mockResolvedValue('site-1'),
    } as any);
    return { service, prisma };
  };

  it('refuses a TECH session on the back-office checklist entry before reading anything', async () => {
    const { service, prisma } = buildRoleGuardedService('TECH');

    await expect(
      service.updateTaskChecklist('order-1', 'task-1', {
        items: [{ id: 'item-1', passed: true }],
      }),
    ).rejects.toMatchObject({
      response: { code: 'WORKSHOP_ROLE_FORBIDDEN' },
    });
    expect(prisma.workshopInspection.findFirst).not.toHaveBeenCalled();
  });

  it('refuses a DEMO session on the mechanic checklist entry before reading anything', async () => {
    const { service, prisma } = buildRoleGuardedService('DEMO');

    await expect(
      service.updateTaskChecklistForMechanic(
        'order-1',
        'task-1',
        { items: [{ id: 'item-1', passed: true }] },
        'site-1',
      ),
    ).rejects.toMatchObject({
      response: { code: 'WORKSHOP_ROLE_FORBIDDEN' },
    });
    expect(prisma.workshopInspection.findFirst).not.toHaveBeenCalled();
  });

  it('loads only the requested task inspection inside the active tenant and site', async () => {
    const expected = { id: 'inspection-1', items: [] };
    const prisma = {
      workshopInspection: { findFirst: vi.fn().mockResolvedValue(expected) },
    } as any;
    const tenantContext = {
      getTenantId: vi.fn().mockResolvedValue('tenant-1'),
    } as any;
    const siteContext = {
      getSiteId: vi.fn().mockResolvedValue('site-1'),
    } as any;
    const service = new WorkshopInspectionService(
      prisma,
      tenantContext,
      siteContext,
    );

    await expect(service.getTaskChecklist('order-1', 'task-1')).resolves.toBe(
      expected,
    );
    expect(prisma.workshopInspection.findFirst).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        workshop_order_id: 'order-1',
        workshop_task_id: 'task-1',
        workshop_order: { site_id: 'site-1' },
      },
      include: { items: { orderBy: { createdAt: 'asc' } } },
    });
  });

  it('updates only items belonging to the scoped inspection', async () => {
    const inspection = { id: 'inspection-1', tenant_id: 'tenant-1', items: [] };
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const findFirst = vi.fn().mockResolvedValue(inspection);
    const tx = {
      workshopOrder: {
        findFirst: vi.fn().mockResolvedValue({ id: 'order-1' }),
      },
      workshopInspectionItem: { updateMany },
    };
    const prisma = {
      workshopInspection: { findFirst },
      workshopInspectionItem: {
        findMany: vi.fn().mockResolvedValue([{ id: 'item-1' }]),
      },
      $transaction: vi.fn((callback) => callback(tx)),
    } as any;
    const service = new WorkshopInspectionService(
      prisma,
      {
        getTenantId: vi.fn().mockResolvedValue('tenant-1'),
        getAuthenticatedUser: vi.fn().mockReturnValue({
          role: 'ADMIN',
          tenantId: 'tenant-1',
          userId: 'user-1',
        }),
      } as any,
      { getSiteId: vi.fn().mockResolvedValue('site-1') } as any,
    );

    await service.updateTaskChecklist('order-1', 'task-1', {
      items: [{ id: 'item-1', passed: false, notes: 'Needs attention' }],
    });

    expect(updateMany).toHaveBeenCalledWith({
      where: {
        id: 'item-1',
        tenant_id: 'tenant-1',
        workshop_inspection_id: 'inspection-1',
      },
      data: { passed: false, notes: 'Needs attention' },
    });
    expect(tx.workshopOrder.findFirst).toHaveBeenCalledWith({
      where: { id: 'order-1', tenant_id: 'tenant-1', site_id: 'site-1' },
      select: { id: true },
    });
    expect(findFirst).toHaveBeenCalledTimes(2);
  });

  it('rejects a site retarget before writing checklist items', async () => {
    const updateMany = vi.fn();
    const prisma = {
      workshopInspection: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'inspection-1',
          tenant_id: 'tenant-1',
          items: [],
        }),
      },
      workshopInspectionItem: {
        findMany: vi.fn().mockResolvedValue([{ id: 'item-1' }]),
      },
      $transaction: vi.fn((callback) =>
        callback({
          workshopOrder: { findFirst: vi.fn().mockResolvedValue(null) },
          workshopInspectionItem: { updateMany },
        }),
      ),
    } as any;
    const service = new WorkshopInspectionService(
      prisma,
      {
        getTenantId: vi.fn().mockResolvedValue('tenant-1'),
        getAuthenticatedUser: vi.fn().mockReturnValue({
          role: 'ADMIN',
          tenantId: 'tenant-1',
          userId: 'user-1',
        }),
      } as any,
      { getSiteId: vi.fn().mockResolvedValue('site-1') } as any,
    );

    await expect(
      service.updateTaskChecklist('order-1', 'task-1', {
        items: [{ id: 'item-1', passed: true }],
      }),
    ).rejects.toThrow('Workshop order is outside the active site.');
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('loads order check-in checklist only when linked to a null-task inspection', async () => {
    const expected = {
      id: 'inspection-order',
      title: 'Annahme-Check',
      items: [
        {
          id: 'item-1',
          label_snapshot: 'Warndreieck',
          passed: null,
          notes: null,
          is_required: true,
          unit: null,
        },
      ],
    };
    const prisma = {
      workshopCheckIn: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ inspection_id: 'inspection-order' }),
      },
      workshopInspection: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'inspection-order',
          title: 'Annahme-Check',
          items: [
            {
              id: 'item-1',
              label_snapshot: 'Warndreieck',
              passed: null,
              notes: null,
              unit: null,
              inspection_template_item: { sort_order: 1, is_required: true },
            },
          ],
        }),
      },
    } as any;
    const service = new WorkshopInspectionService(
      prisma,
      {
        getTenantId: vi.fn().mockResolvedValue('tenant-1'),
        getAuthenticatedUser: vi.fn().mockReturnValue({
          role: 'ADMIN',
          tenantId: 'tenant-1',
          userId: 'user-1',
        }),
      } as any,
      { getSiteId: vi.fn().mockResolvedValue('site-1') } as any,
    );

    await expect(service.getOrderCheckInChecklist('order-1')).resolves.toEqual(
      expected,
    );
    expect(prisma.workshopInspection.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workshop_task_id: null,
          workshop_order_id: 'order-1',
        }),
      }),
    );
  });

  it('rejects checklist items outside the scoped inspection', async () => {
    const prisma = {
      workshopInspection: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'inspection-1',
          tenant_id: 'tenant-1',
          items: [],
        }),
      },
      workshopInspectionItem: { findMany: vi.fn().mockResolvedValue([]) },
    } as any;
    const service = new WorkshopInspectionService(
      prisma,
      {
        getTenantId: vi.fn().mockResolvedValue('tenant-1'),
        getAuthenticatedUser: vi.fn().mockReturnValue({
          role: 'ADMIN',
          tenantId: 'tenant-1',
          userId: 'user-1',
        }),
      } as any,
      { getSiteId: vi.fn().mockResolvedValue('site-1') } as any,
    );

    await expect(
      service.updateTaskChecklist('order-1', 'task-1', {
        items: [{ id: 'foreign-item', passed: true }],
      }),
    ).rejects.toThrow('One or more checklist items are invalid.');
  });
});
