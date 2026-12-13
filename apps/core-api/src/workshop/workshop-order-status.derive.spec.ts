import {
  Prisma,
  WorkshopOrderStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import { deriveOrderStatus } from './workshop-order.helpers.js';
import { recalculateAndApplyOrderStatus } from './workshop-task.helpers.js';

describe('deriveOrderStatus with SCHEDULED start status', () => {
  const { NOT_STARTED, IN_PROGRESS, DONE } = WorkshopTaskStatus;

  it('keeps SCHEDULED when tasks are only added (all NOT_STARTED)', () => {
    expect(
      deriveOrderStatus([NOT_STARTED], WorkshopOrderStatus.SCHEDULED),
    ).toBe(WorkshopOrderStatus.SCHEDULED);
    expect(deriveOrderStatus([], WorkshopOrderStatus.SCHEDULED)).toBe(
      WorkshopOrderStatus.SCHEDULED,
    );
  });

  it('moves to IN_PROGRESS once a task begins', () => {
    expect(
      deriveOrderStatus(
        [NOT_STARTED, IN_PROGRESS],
        WorkshopOrderStatus.SCHEDULED,
      ),
    ).toBe(WorkshopOrderStatus.IN_PROGRESS);
  });

  it('moves to COMPLETED when all tasks are done', () => {
    expect(deriveOrderStatus([DONE], WorkshopOrderStatus.SCHEDULED)).toBe(
      WorkshopOrderStatus.COMPLETED,
    );
  });

  it('still derives INTAKE for non-scheduled orders', () => {
    expect(deriveOrderStatus([NOT_STARTED], WorkshopOrderStatus.INTAKE)).toBe(
      WorkshopOrderStatus.INTAKE,
    );
    expect(deriveOrderStatus([NOT_STARTED])).toBe(WorkshopOrderStatus.INTAKE);
  });
});

describe('recalculateAndApplyOrderStatus', () => {
  it('reads the order status in tenant/site scope and keeps SCHEDULED', async () => {
    const tx = {
      workshopTask: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ status: WorkshopTaskStatus.NOT_STARTED }]),
      },
      workshopOrder: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ status: WorkshopOrderStatus.SCHEDULED }),
      },
    } as unknown as Prisma.TransactionClient;
    const apply = jest.fn().mockResolvedValue(false);

    await recalculateAndApplyOrderStatus({
      tx,
      tenantId: 't1',
      orderId: 'o1',
      siteId: 's1',
      applyDerivedStatus: apply,
    });

    expect(tx.workshopOrder.findFirst).toHaveBeenCalledWith({
      where: { id: 'o1', tenant_id: 't1', site_id: 's1' },
      select: { status: true },
    });
    expect(apply).toHaveBeenCalledWith(
      tx,
      't1',
      'o1',
      WorkshopOrderStatus.SCHEDULED,
    );
  });
});
