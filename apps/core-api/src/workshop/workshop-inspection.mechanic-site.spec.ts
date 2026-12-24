import { NotFoundException } from '@nestjs/common';
import { WorkshopInspectionService } from './workshop-inspection.service.js';

describe('WorkshopInspectionService mechanic checklist (AUT-2705)', () => {
  const findFirst = jest.fn();
  const getSiteId = jest.fn().mockResolvedValue('site-active');
  const service = new WorkshopInspectionService(
    { workshopInspection: { findFirst } } as never,
    { getTenantId: () => Promise.resolve('tenant-1') } as never,
    { getSiteId } as never,
  );

  beforeEach(() => jest.clearAllMocks());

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
    const updateMany = jest.fn();
    const orderFindFirst = jest.fn();
    const tx = {
      workshopOrder: { findFirst: orderFindFirst },
      workshopInspectionItem: { updateMany },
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

    it('writes nothing when the order is not at that site', async () => {
      orderFindFirst.mockResolvedValue(null);

      await expect(save()).rejects.toBeInstanceOf(NotFoundException);
      expect(updateMany).not.toHaveBeenCalled();
    });
  });
});
