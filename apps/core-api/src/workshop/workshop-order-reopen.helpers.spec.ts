import { describe, expect, it, vi } from 'vitest';
import { ConflictException, NotFoundException } from '@nestjs/common';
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
  bayError?: Error;
  withoutWindow?: boolean;
  reserved?: boolean;
}) {
  const restored = {
    id: 'wo-1',
    status: options.withoutWindow
      ? WorkshopOrderStatus.INTAKE
      : WorkshopOrderStatus.SCHEDULED,
    bay_id: 'bay-1',
    scheduled_start_at: options.withoutWindow
      ? null
      : new Date(Date.now() + 86_400_000),
    scheduled_end_at: options.withoutWindow
      ? null
      : new Date(Date.now() + 90_000_000),
    tasks: [],
  };
  const tx = {
    workshopOrder: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findFirstOrThrow: vi.fn().mockResolvedValue(restored),
    },
    workshopTaskLineItem: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findMany: vi.fn().mockResolvedValue([]),
    },
    workshopTask: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    auditLog: { create: vi.fn() },
  };
  const tryReservePartLine = vi
    .fn()
    .mockResolvedValue(options.reserved ?? true);
  const assertBayFreeForOrder = vi.fn(async () => {
    if (options.bayError) throw options.bayError;
  });
  const appendInTx = vi.fn();
  const services = {
    tenantContext: {
      getTenantId: vi.fn().mockResolvedValue('tenant-1'),
      getAuthenticatedUser: vi.fn().mockReturnValue({ role: 'ADMIN' }),
    },
    siteContext: {
      getSiteId: vi.fn().mockResolvedValue('site-1'),
      listAuthorizedSiteIds: vi.fn().mockResolvedValue(['site-1']),
    },
    scheduleService: { assertBayFreeForOrder },
    domainEventStore: { appendInTx },
    positionPlan: { tryReservePartLine },
    prisma: {
      workshopOrder: {
        findFirst: vi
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
      $transaction: vi.fn((cb: (client: typeof tx) => unknown) => cb(tx)),
    },
  };
  return {
    services: services as never,
    tx,
    tryReservePartLine,
    assertBayFreeForOrder,
    appendInTx,
  };
}

const bayConflict = (code: string) => new ConflictException({ code });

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

  it('has an issued part that went back to its bin picked again (AUT-4826)', async () => {
    const { services, tx, tryReservePartLine } = createServices({
      snapshot: {
        ...snapshot,
        lines: [{ ...line, partExecutionStatus: 'CONSUMED' }],
      },
    });

    await executeReopenCancelledOrder(services, 'wo-1');

    expect(tx.workshopTaskLineItem.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          part_execution_status: 'PENDING_PICK',
        }),
      }),
    );
    expect(tryReservePartLine).toHaveBeenCalledTimes(1);
  });

  it('names a taken bay and missing stock instead of failing', async () => {
    const { services, tx } = createServices({
      bayError: bayConflict('WORKSHOP_BAY_OCCUPIED'),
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
    [
      'held by an online request',
      bayConflict('WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST'),
    ],
    [
      'held by an online request, without details',
      bayConflict('WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST_NO_DETAILS'),
    ],
    ['deactivated', new NotFoundException('Bay bay-1 not found')],
  ])('drops and names a bay that is %s', async (_case, bayError) => {
    const { services, tx } = createServices({ bayError });

    const { conflicts } = await executeReopenCancelledOrder(services, 'wo-1');

    expect(conflicts.bayName).toBe('Lift 2');
    expect(tx.workshopOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { bay_id: null } }),
    );
  });

  it('checks the bay of a checked-in order without a time window', async () => {
    const { services, assertBayFreeForOrder } = createServices({
      withoutWindow: true,
      bayError: bayConflict('WORKSHOP_BAY_OCCUPIED'),
    });

    const { conflicts } = await executeReopenCancelledOrder(services, 'wo-1');

    expect(assertBayFreeForOrder).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: 'wo-1', bayId: 'bay-1' }),
    );
    expect(conflicts.bayName).toBe('Lift 2');
  });

  it('fails when the bay check breaks for another reason', async () => {
    const { services } = createServices({ bayError: new Error('db down') });

    await expect(executeReopenCancelledOrder(services, 'wo-1')).rejects.toThrow(
      'db down',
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
