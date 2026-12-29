import { ConflictException } from '@nestjs/common';
import { WorkshopOrderStatus } from '@prisma/client';
import { executeReopenCancelledOrder } from './workshop-order-reopen.helpers.js';

const line = {
  id: 'line-1',
  workshopTaskId: 'task-1',
  catalogItemId: 'cat-1',
  description: 'Bremsbelagsatz',
  quantity: '2',
  partExecutionStatus: 'STAGED',
  lineDiscountValue: null,
  reserved: '2',
};

const snapshot = {
  status: WorkshopOrderStatus.SCHEDULED,
  rescheduleNoticeFrom: null,
  withdrawnEstimates: true,
  customerNotified: false,
  noticeIds: [],
  lines: [line],
};

function createServices(options: {
  status?: WorkshopOrderStatus;
  snapshot?: unknown;
  bayTaken?: boolean;
  reserved?: boolean;
}) {
  const restored = {
    id: 'wo-1',
    status: WorkshopOrderStatus.SCHEDULED,
    bay_id: 'bay-1',
    scheduled_start_at: new Date(Date.now() + 86_400_000),
    scheduled_end_at: new Date(Date.now() + 90_000_000),
    tasks: [],
  };
  const tx = {
    workshopOrder: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirstOrThrow: jest.fn().mockResolvedValue(restored),
    },
    workshopTaskLineItem: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    workshopTask: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    auditLog: { create: jest.fn() },
  };
  const tryReservePartLine = jest
    .fn()
    .mockResolvedValue(options.reserved ?? true);
  const assertBayFreeForOrder = jest.fn(async () => {
    if (options.bayTaken) {
      throw new ConflictException({ code: 'WORKSHOP_BAY_OCCUPIED' });
    }
  });
  const appendInTx = jest.fn();
  const services = {
    tenantContext: {
      getTenantId: jest.fn().mockResolvedValue('tenant-1'),
      getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
    },
    siteContext: {
      getSiteId: jest.fn().mockResolvedValue('site-1'),
      listAuthorizedSiteIds: jest.fn().mockResolvedValue(['site-1']),
    },
    scheduleService: { assertBayFreeForOrder },
    domainEventStore: { appendInTx },
    positionPlan: { tryReservePartLine },
    prisma: {
      workshopOrder: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce({
            status: options.status ?? WorkshopOrderStatus.CANCELLED,
            site_id: 'site-1',
            bay: { name: 'Lift 2' },
          })
          .mockResolvedValueOnce({
            cancel_snapshot:
              options.snapshot === undefined ? snapshot : options.snapshot,
            cancelled_at: new Date(),
            cancelled_by: 'user-1',
            cancel_reason: 'NO_SHOW',
            cancel_note: null,
          }),
      },
      $transaction: jest.fn((cb: (client: typeof tx) => unknown) => cb(tx)),
    },
  };
  return {
    services: services as never,
    tx,
    tryReservePartLine,
    appendInTx,
  };
}

describe('executeReopenCancelledOrder (AUT-4028)', () => {
  it('restores status and lines, reserves again and writes event and audit', async () => {
    const { services, tx, tryReservePartLine, appendInTx } = createServices({});

    const { conflicts } = await executeReopenCancelledOrder(services, 'wo-1');

    expect(tx.workshopOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          status: WorkshopOrderStatus.CANCELLED,
        }),
        data: expect.objectContaining({
          status: WorkshopOrderStatus.SCHEDULED,
          cancel_round: { increment: 1 },
        }),
      }),
    );
    // Picked parts went back to the bin, so they wait for picking again.
    expect(tx.workshopTaskLineItem.updateMany).toHaveBeenCalledWith({
      where: { id: 'line-1', tenant_id: 'tenant-1' },
      data: {
        quantity: '2',
        part_execution_status: 'PENDING_PICK',
        line_discount_value: null,
      },
    });
    expect(tryReservePartLine).toHaveBeenCalledTimes(1);
    expect(appendInTx).toHaveBeenCalledTimes(1);
    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
    expect(conflicts).toEqual({
      bayName: null,
      appointmentPast: false,
      parts: [],
      estimateWithdrawn: true,
      customerNotified: false,
    });
  });

  it('names a taken bay and missing stock instead of failing', async () => {
    const { services, tx } = createServices({
      bayTaken: true,
      reserved: false,
    });

    const { conflicts } = await executeReopenCancelledOrder(services, 'wo-1');

    expect(conflicts.bayName).toBe('Lift 2');
    expect(conflicts.parts).toEqual([
      { description: 'Bremsbelagsatz', quantity: 2 },
    ]);
    expect(tx.workshopOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { bay_id: null } }),
    );
  });

  it.each([
    ['an open order', { status: WorkshopOrderStatus.SCHEDULED }],
    ['a cancellation without a snapshot', { snapshot: null }],
  ])('refuses %s', async (_name, options) => {
    const { services, tx } = createServices(options);

    await expect(
      executeReopenCancelledOrder(services, 'wo-1'),
    ).rejects.toMatchObject({
      response: { code: 'WORKSHOP_ORDER_REOPEN_UNAVAILABLE' },
    });
    expect(tx.workshopOrder.updateMany).not.toHaveBeenCalled();
  });
});
