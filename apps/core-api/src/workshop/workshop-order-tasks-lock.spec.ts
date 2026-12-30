import { describe, expect, it, jest } from '@jest/globals';
import type { Prisma } from '@prisma/client';
import { lockTasksForStandardFees } from './workshop-order-tasks-lock.js';

describe('lockTasksForStandardFees', () => {
  const scope = { tenantId: 'tenant-1', orderId: 'order-1' };

  const client = (fee: { id: string } | null) => {
    const tx = {
      standardFee: { findFirst: () => Promise.resolve(fee) },
      workshopTask: {
        findMany: jest
          .fn<(args: unknown) => Promise<Array<{ id: string }>>>()
          .mockResolvedValue([{ id: 'task-2' }, { id: 'task-1' }]),
      },
      $queryRaw: jest.fn(() => Promise.resolve([])),
    };
    return { tx, asClient: tx as unknown as Prisma.TransactionClient };
  };

  it('locks no other task for a company without standard fees', async () => {
    const { tx, asClient } = client(null);

    await lockTasksForStandardFees(asClient, scope);

    expect(tx.workshopTask.findMany).not.toHaveBeenCalled();
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('locks all tasks of the order in one statement for a company with standard fees', async () => {
    const { tx, asClient } = client({ id: 'fee-1' });

    await lockTasksForStandardFees(asClient, scope);

    expect(tx.workshopTask.findMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', workshop_order_id: 'order-1' },
      select: { id: true },
    });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  });
});
