import { describe, expect, it, vi } from 'vitest';
import { VehicleNoticeStatus } from '@prisma/client';
import { ConflictException } from '@nestjs/common';
import {
  assertNoticeTaskTitleKept,
  completeNoticesForOrder,
  releaseNoticesForCancelledOrder,
  releaseNoticesForDeletedTask,
} from './vehicle-notice-order-completion.js';
import { noticeTaskTitle } from './vehicle-notice-task-title.js';

const notice = (id: string, extRef = 'CAMP-1') => ({
  id,
  tenant_id: 'tenant-1',
  vehicle_id: 'vehicle-1',
  type: 'CAMPAIGN' as const,
  title: 'Campaign',
  body: null,
  status: VehicleNoticeStatus.OPEN,
  external_ref: extRef,
  due_date: null,
  resolved_at: null,
  resolved_workshop_order_id: 'order-1',
});

function buildTx(
  planned: Array<ReturnType<typeof notice>>,
  tasks: Array<{ title: string }>,
  count = 1,
) {
  return {
    vehicleNotice: {
      findMany: vi.fn().mockResolvedValue(planned),
      updateMany: vi.fn().mockResolvedValue({ count }),
    },
    workshopTask: {
      findMany: vi.fn().mockResolvedValue(tasks),
      findFirst: vi.fn().mockResolvedValue(tasks[0] ?? null),
    },
    auditLog: { create: vi.fn() },
  };
}

describe('completeNoticesForOrder', () => {
  it('closes a planned notice whose campaign task is done and audits it', async () => {
    const planned = notice('n-1');
    const tx = buildTx([planned], [{ title: noticeTaskTitle(planned) }]);

    const closed = await completeNoticesForOrder(
      tx as never,
      'tenant-1',
      'order-1',
    );

    expect(closed).toBe(1);
    expect(tx.vehicleNotice.findMany.mock.calls[0][0].where).toEqual({
      tenant_id: 'tenant-1',
      status: VehicleNoticeStatus.OPEN,
      resolved_workshop_order_id: 'order-1',
    });
    expect(tx.vehicleNotice.updateMany.mock.calls[0][0].data.status).toBe(
      VehicleNoticeStatus.DONE,
    );
    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
  });

  it('AUT-3886: counts no task the customer declined as carried out', async () => {
    const tx = buildTx([notice('n-1')], []);

    await completeNoticesForOrder(tx as never, 'tenant-1', 'order-1');

    expect(tx.workshopTask.findMany.mock.calls[0][0].where).toMatchObject({
      customer_declined_at: null,
    });
  });

  it('does not close a planned notice whose campaign task was deleted, and releases it', async () => {
    const tx = buildTx([notice('n-1')], [{ title: 'Oil change' }]);

    const closed = await completeNoticesForOrder(
      tx as never,
      'tenant-1',
      'order-1',
    );

    expect(closed).toBe(0);
    expect(tx.vehicleNotice.updateMany.mock.calls[0][0].data).toEqual({
      resolved_workshop_order_id: null,
    });
  });

  it('does nothing when no notice is planned on the order', async () => {
    const tx = buildTx([], []);

    await expect(
      completeNoticesForOrder(tx as never, 'tenant-1', 'order-1'),
    ).resolves.toBe(0);
    expect(tx.workshopTask.findMany).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('skips a notice that was closed concurrently', async () => {
    const planned = notice('n-1');
    const tx = buildTx([planned], [{ title: noticeTaskTitle(planned) }], 0);

    await expect(
      completeNoticesForOrder(tx as never, 'tenant-1', 'order-1'),
    ).resolves.toBe(0);
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });
});

describe('releaseNoticesForDeletedTask', () => {
  it('releases the notice planned by the deleted campaign task', async () => {
    const planned = notice('n-1');
    const tx = buildTx(
      [planned, notice('n-2', 'OTHER')],
      [{ title: noticeTaskTitle(planned) }],
    );

    await releaseNoticesForDeletedTask(
      tx as never,
      'tenant-1',
      'order-1',
      'task-1',
    );

    expect(tx.vehicleNotice.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.vehicleNotice.updateMany.mock.calls[0][0].where.id).toBe('n-1');
    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
  });

  it('leaves the notices alone when an ordinary task is deleted', async () => {
    const tx = buildTx([notice('n-1')], [{ title: 'Oil change' }]);

    await releaseNoticesForDeletedTask(
      tx as never,
      'tenant-1',
      'order-1',
      'task-1',
    );

    expect(tx.vehicleNotice.updateMany).not.toHaveBeenCalled();
  });
});

describe('assertNoticeTaskTitleKept', () => {
  const title = noticeTaskTitle(notice('n-1'));

  it('rejects renaming the campaign task of a planned notice', async () => {
    const tx = buildTx([notice('n-1')], []);

    await expect(
      assertNoticeTaskTitleKept(
        tx as never,
        'tenant-1',
        'order-1',
        title,
        'Renamed',
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it.each([
    ['an unchanged title', title, title, [notice('n-1')]],
    ['no title in the update', title, undefined, [notice('n-1')]],
    ['an ordinary task', 'Oil change', 'Oil and filter', [notice('n-1')]],
    ['an order without planned notices', title, 'Renamed', []],
  ])('allows %s', async (_name, current, next, planned) => {
    const tx = buildTx(planned, []);

    await expect(
      assertNoticeTaskTitleKept(
        tx as never,
        'tenant-1',
        'order-1',
        current,
        next,
      ),
    ).resolves.toBeUndefined();
  });
});

describe('releaseNoticesForCancelledOrder', () => {
  it('releases every planned notice of the order and audits each, tenant scoped', async () => {
    const tx = buildTx([notice('n-1'), notice('n-2', 'OTHER')], []);

    await releaseNoticesForCancelledOrder(tx as never, 'tenant-1', 'order-1');

    expect(tx.vehicleNotice.findMany.mock.calls[0][0].where).toEqual({
      tenant_id: 'tenant-1',
      status: VehicleNoticeStatus.OPEN,
      resolved_workshop_order_id: 'order-1',
    });
    expect(tx.vehicleNotice.updateMany.mock.calls.map(([a]) => a)).toEqual(
      ['n-1', 'n-2'].map((id) => ({
        where: { id, tenant_id: 'tenant-1', status: VehicleNoticeStatus.OPEN },
        data: { resolved_workshop_order_id: null },
      })),
    );
    expect(tx.auditLog.create).toHaveBeenCalledTimes(2);
  });

  it('writes nothing when no notice is planned on the order', async () => {
    const tx = buildTx([], []);

    await releaseNoticesForCancelledOrder(tx as never, 'tenant-1', 'order-1');

    expect(tx.vehicleNotice.updateMany).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });
});
