import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { WorkshopInspectionService } from './workshop-inspection.service.js';

describe('WorkshopInspectionService mechanic checklist (AUT-2705)', () => {
  const findFirst = vi.fn();
  const getSiteId = vi.fn().mockResolvedValue('site-active');
  const service = new WorkshopInspectionService(
    { workshopInspection: { findFirst } } as never,
    { getTenantId: () => Promise.resolve('tenant-1') } as never,
    { getSiteId } as never,
  );

  beforeEach(() => vi.clearAllMocks());

  it('reads the checklist at the order site, not the active site, tenant and site scoped', async () => {
    findFirst.mockResolvedValue({ id: 'inspection-1' });

    await expect(
      service.getTaskChecklistForMechanic('order-1', 'task-1', 'site-order'),
    ).resolves.toEqual({ id: 'inspection-1' });

    expect(getSiteId).not.toHaveBeenCalled();
    expect(findFirst.mock.calls[0][0].where).toEqual({
      tenant_id: 'tenant-1',
      workshop_order_id: 'order-1',
      workshop_task_id: 'task-1',
      workshop_order: { site_id: 'site-order' },
    });
  });

  it('keeps the active-site filter for the back-office read', async () => {
    findFirst.mockResolvedValue({ id: 'inspection-1' });

    await service.getTaskChecklist('order-1', 'task-1');

    expect(findFirst.mock.calls[0][0].where.workshop_order).toEqual({
      site_id: 'site-active',
    });
  });

  it('answers 404 when the task has no checklist', async () => {
    findFirst.mockResolvedValue(null);

    await expect(
      service.getTaskChecklistForMechanic('order-1', 'task-1', 'site-order'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  describe('write (AUT-3191)', () => {
    const updateMany = vi.fn();
    const orderFindFirst = vi.fn();
    const taskFindFirst = vi.fn();
    const taskRecord = (status: string, orderStatus: string) => ({
      status,
      workshop_order: { status: orderStatus },
    });
    beforeEach(() => {
      taskFindFirst.mockResolvedValue(
        taskRecord('IN_PROGRESS', 'IN_PROGRESS'),
      );
    });
    const tx = {
      workshopOrder: { findFirst: orderFindFirst },
      workshopInspectionItem: { updateMany },
      workshopTask: { findFirst: taskFindFirst },
    };
    const writer = new WorkshopInspectionService(
      {
        workshopInspection: {
          findFirst: () =>
            Promise.resolve({ id: 'inspection-1', tenant_id: 'tenant-1' }),
        },
        workshopInspectionItem: {
          findMany: () => Promise.resolve([{ id: 'item-1' }]),
        },
        $transaction: (run: (client: typeof tx) => Promise<void>) => run(tx),
      } as never,
      {
        getTenantId: () => Promise.resolve('tenant-1'),
        getAuthenticatedUser: () => ({ role: 'TECH', tenantId: 'tenant-1' }),
      } as never,
      { getSiteId } as never,
    );
    const save = () =>
      writer.updateTaskChecklistForMechanic(
        'order-1',
        'task-1',
        { items: [{ id: 'item-1', passed: true }] },
        'site-order',
      );

    it('saves at the order site without asking for the active site', async () => {
      orderFindFirst.mockResolvedValue({ id: 'order-1' });

      await save();

      expect(getSiteId).not.toHaveBeenCalled();
      expect(orderFindFirst.mock.calls[0][0].where).toEqual({
        id: 'order-1',
        tenant_id: 'tenant-1',
        site_id: 'site-order',
      });
      expect(updateMany).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['DONE', 'COMPLETED', 'TASK_ALREADY_COMPLETED'],
      ['DONE', 'INVOICED', 'TASK_ALREADY_COMPLETED'],
      ['IN_PROGRESS', 'INVOICED', 'MECHANIC_ORDER_CLOSED'],
    ])(
      'writes nothing for a %s task on a %s order (AUT-3203)',
      async (status, orderStatus, code) => {
        orderFindFirst.mockResolvedValue({ id: 'order-1' });
        taskFindFirst.mockResolvedValue(taskRecord(status, orderStatus));

        await expect(save()).rejects.toMatchObject({ response: { code } });
        expect(taskFindFirst.mock.calls[0][0].where).toEqual({
          id: 'task-1',
          tenant_id: 'tenant-1',
        });
        expect(updateMany).not.toHaveBeenCalled();
      },
    );

    it('writes nothing when the order is not at that site', async () => {
      orderFindFirst.mockResolvedValue(null);

      await expect(save()).rejects.toBeInstanceOf(NotFoundException);
      expect(updateMany).not.toHaveBeenCalled();
    });
  });
});
