import { ConflictException, NotFoundException } from '@nestjs/common';
import { WorkshopPartLineExecutionStatus } from '@prisma/client';
import { cancelOpenPartRequest } from './workshop-part-request-cancel.js';

describe('cancelOpenPartRequest', () => {
  const tx = {
    invoiceItem: { findFirst: jest.fn() },
    workshopTaskLineItem: { findFirst: jest.fn(), updateMany: jest.fn() },
    workshopTask: { updateMany: jest.fn() },
    auditLog: { create: jest.fn() },
  };
  const audit = tx.auditLog.create;
  const params = {
    tenantId: 't1',
    siteId: 's1',
    lineItemId: 'li-1',
    source: 'test',
  };
  const line = {
    id: 'li-1',
    description: 'Wischerblatt',
    quantity: 1,
    catalog_item_id: null,
    part_execution_status: WorkshopPartLineExecutionStatus.REQUESTED,
    workshop_task_id: 'task-1',
    workshop_task: { workshop_order_id: 'wo-1' },
  };

  beforeEach(() => jest.clearAllMocks());

  it('sets REQUESTED to CANCELLED and writes an audit row with the status change', async () => {
    tx.workshopTaskLineItem.findFirst.mockResolvedValue(line);
    tx.workshopTaskLineItem.updateMany.mockResolvedValue({ count: 1 });

    const result = await cancelOpenPartRequest(tx as never, params);

    expect(result).toEqual({ orderId: 'wo-1', taskId: 'task-1' });
    expect(tx.workshopTaskLineItem.updateMany.mock.calls[0][0]).toMatchObject({
      where: {
        part_execution_status: WorkshopPartLineExecutionStatus.REQUESTED,
        catalog_item_id: null,
      },
      data: {
        part_execution_status: WorkshopPartLineExecutionStatus.CANCELLED,
      },
    });
    expect(audit.mock.calls[0][0].data).toMatchObject({
      entity_type: 'WorkshopTaskLineItem',
      entity_id: 'li-1',
      source: 'test',
      before: expect.objectContaining({ part_execution_status: 'REQUESTED' }),
      after: { part_execution_status: 'CANCELLED' },
    });
  });

  it('answers 409 WORKSHOP_PART_REQUEST_NOT_OPEN when the line is no longer open and writes no audit', async () => {
    tx.workshopTaskLineItem.findFirst.mockResolvedValue(line);
    tx.workshopTaskLineItem.updateMany.mockResolvedValue({ count: 0 });

    const error = await cancelOpenPartRequest(tx as never, params).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'WORKSHOP_PART_REQUEST_NOT_OPEN',
    });
    expect(audit).not.toHaveBeenCalled();
  });

  it('scopes the mechanic route to its task and answers 404 for a foreign line', async () => {
    tx.workshopTaskLineItem.findFirst.mockResolvedValue(null);
    await expect(
      cancelOpenPartRequest(tx as never, { ...params, taskId: 'task-9' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(
      tx.workshopTaskLineItem.findFirst.mock.calls[0][0].where,
    ).toMatchObject({
      workshop_task_id: 'task-9',
    });
  });
});
