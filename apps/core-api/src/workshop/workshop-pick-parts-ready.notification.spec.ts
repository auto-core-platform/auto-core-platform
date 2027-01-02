import { describe, expect, it, vi } from 'vitest';
import {
  NotificationChannel,
  NotificationEventType,
  WorkshopPartLineExecutionStatus,
  type Prisma,
} from '@prisma/client';
import { enqueuePartsReadyNotices } from './workshop-pick-parts-ready.notification.js';

type Status = WorkshopPartLineExecutionStatus | null;

function task(overrides: {
  mechanicId?: string | null;
  orderMechanicId?: string | null;
  statuses: Status[];
  tote?: string | null;
}) {
  return {
    id: 'task-1',
    mechanic_id: overrides.mechanicId ?? null,
    line_items_version: 4,
    workshop_order: {
      id: 'order-1',
      mechanic_id: overrides.orderMechanicId ?? null,
      stagingLocation:
        overrides.tote === null
          ? null
          : { code: overrides.tote ?? 'ZZ-TOTE-W1' },
    },
    line_items: overrides.statuses.map((part_execution_status) => ({
      part_execution_status,
    })),
  };
}

function setup(tasks: ReturnType<typeof task>[]) {
  const findMany = vi.fn().mockResolvedValue(tasks);
  const createMany = vi.fn().mockResolvedValue({ count: tasks.length });
  const tx = {
    workshopTask: { findMany },
    notificationOutbox: { createMany },
  } as unknown as Prisma.TransactionClient;
  const pushNotifier = { enqueueInTx: vi.fn().mockResolvedValue(['push-1']) };
  return { tx, findMany, createMany, pushNotifier };
}

const PARAMS = { tenantId: 'tenant-1', siteId: 'site-1', taskIds: ['task-1'] };
const PARAMS_TWO = { ...PARAMS, taskIds: ['task-1', 'task-2'] };
const STAGED = WorkshopPartLineExecutionStatus.STAGED;
const PENDING = WorkshopPartLineExecutionStatus.PENDING_PICK;

describe('enqueuePartsReadyNotices', () => {
  it('writes an in-app row for the order mechanic when every line is staged', async () => {
    const { tx, findMany, createMany, pushNotifier } = setup([
      task({ orderMechanicId: 'mech-1', statuses: [STAGED, STAGED] }),
    ]);

    await enqueuePartsReadyNotices(tx, pushNotifier, PARAMS);

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 'tenant-1', id: { in: ['task-1'] } },
      }),
    );
    const rows = createMany.mock.calls[0][0].data;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      tenant_id: 'tenant-1',
      event_type: NotificationEventType.WORKSHOP_PARTS_READY,
      channel: NotificationChannel.IN_APP,
      idempotency_key: expect.stringContaining('employee:mech-1'),
      workshop_order_id: 'order-1',
      payload: {
        taskId: 'task-1',
        workshopOrderId: 'order-1',
        stagingToteCode: 'ZZ-TOTE-W1',
      },
    });
    expect(createMany.mock.calls[0][0].skipDuplicates).toBe(true);
    expect(pushNotifier.enqueueInTx).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        eventType: NotificationEventType.WORKSHOP_PARTS_READY,
        siteId: 'site-1',
        extraEmployeeIds: ['mech-1'],
      }),
      expect.any(Date),
    );
  });

  it('prefers the task mechanic over the order mechanic', async () => {
    const { tx, createMany, pushNotifier } = setup([
      task({
        mechanicId: 'mech-task',
        orderMechanicId: 'mech-order',
        statuses: [STAGED],
      }),
    ]);
    await enqueuePartsReadyNotices(tx, pushNotifier, PARAMS);
    expect(createMany.mock.calls[0][0].data[0].idempotency_key).toContain(
      'employee:mech-task',
    );
  });

  it('writes nothing while a line is still waiting for the pick', async () => {
    const { tx, createMany, pushNotifier } = setup([
      task({ mechanicId: 'mech-1', statuses: [STAGED, PENDING] }),
    ]);
    await enqueuePartsReadyNotices(tx, pushNotifier, PARAMS);
    expect(createMany).not.toHaveBeenCalled();
    expect(pushNotifier.enqueueInTx).not.toHaveBeenCalled();
  });

  it('ignores free-text parts the parts desk excluded from picking (AUT-4089)', async () => {
    const { tx, findMany, pushNotifier } = setup([
      task({ orderMechanicId: 'mech-1', statuses: [STAGED] }),
    ]);

    await enqueuePartsReadyNotices(tx, pushNotifier, PARAMS);

    expect(findMany.mock.calls[0][0].select.line_items.where.NOT).toEqual({
      catalog_item_id: null,
      pick_excluded: true,
    });
  });

  it('writes nothing without an assigned mechanic or without part lines', async () => {
    const { tx, createMany, pushNotifier } = setup([
      task({ statuses: [STAGED] }),
      { ...task({ mechanicId: 'mech-1', statuses: [] }), id: 'task-2' },
    ]);
    await enqueuePartsReadyNotices(tx, pushNotifier, PARAMS_TWO);
    expect(createMany).not.toHaveBeenCalled();
  });

  it('does not query for an empty task list', async () => {
    const { tx, findMany, pushNotifier } = setup([]);
    await enqueuePartsReadyNotices(tx, pushNotifier, {
      ...PARAMS,
      taskIds: [],
    });
    expect(findMany).not.toHaveBeenCalled();
  });
});
