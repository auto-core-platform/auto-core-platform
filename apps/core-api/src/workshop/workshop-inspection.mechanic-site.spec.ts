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

  it('reads the checklist of a task at any member site, not tied to the active site', async () => {
    findFirst.mockResolvedValue({ id: 'inspection-1' });

    await expect(
      service.getTaskChecklistForMechanic('order-1', 'task-1'),
    ).resolves.toEqual({ id: 'inspection-1' });

    expect(getSiteId).not.toHaveBeenCalled();
    expect(findFirst.mock.calls[0][0].where).toEqual({
      tenant_id: 'tenant-1',
      workshop_order_id: 'order-1',
      workshop_task_id: 'task-1',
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
      service.getTaskChecklistForMechanic('order-1', 'task-1'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
