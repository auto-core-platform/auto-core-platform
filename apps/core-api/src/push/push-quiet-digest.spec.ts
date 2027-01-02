import { describe, expect, it, vi } from 'vitest';
import { NotificationEventType } from '@prisma/client';
import {
  claimHeldRows,
  isSettled,
  PUSH_HELD_REASON,
  queueQuietDigest,
} from './push-quiet-digest.js';

const NOW = new Date('2026-12-01T20:00:00.000Z');
const UNTIL = new Date('2026-12-02T06:00:00.000Z');

function db(found: { line?: unknown; task?: unknown } = {}, created = 1): any {
  return {
    notificationOutbox: {
      createMany: vi.fn().mockResolvedValue({ count: created }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findMany: vi.fn().mockResolvedValue([]),
    },
    workshopTaskLineItem: {
      findFirst: vi.fn().mockResolvedValue(found.line ?? null),
    },
    workshopTask: {
      findFirst: vi.fn().mockResolvedValue(found.task ?? null),
    },
  };
}

const hold = {
  tenantId: 'tenant-1',
  userId: 'user-1',
  until: UNTIL,
  timeZone: 'Europe/Vienna',
};

describe('queueQuietDigest', () => {
  it('queues one row per user and end of quiet hours, due at that end', async () => {
    const tx = db();

    await expect(queueQuietDigest(tx, hold, NOW)).resolves.toEqual(
      expect.any(String),
    );

    expect(tx.notificationOutbox.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          event_type: 'PUSH_QUIET_DIGEST',
          idempotency_key:
            'PUSH_QUIET_DIGEST:2026-12-02T06:00:00.000Z:user:user-1:PUSH',
          status: 'PENDING',
          next_attempt_at: UNTIL,
          recipient_user_id: 'user-1',
          payload: { timeZone: 'Europe/Vienna' },
        }),
      ],
      skipDuplicates: true,
    });
  });

  it('returns nothing to wake when that digest is queued already', async () => {
    await expect(queueQuietDigest(db({}, 0), hold, NOW)).resolves.toBeNull();
  });
});

describe('claimHeldRows', () => {
  it('takes the held rows of this user only and reads what this digest took', async () => {
    const client = db();

    await claimHeldRows(
      client,
      { outboxId: 'digest-1', tenantId: 'tenant-1', userId: 'user-1' },
      NOW,
    );

    expect(client.notificationOutbox.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        tenant_id: 'tenant-1',
        recipient_user_id: 'user-1',
        suppressed_reason: PUSH_HELD_REASON,
      }),
      data: { suppressed_reason: 'QUIET_HOURS_DIGEST:digest-1' },
    });
    expect(client.notificationOutbox.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          suppressed_reason: 'QUIET_HOURS_DIGEST:digest-1',
        }),
      }),
    );
  });
});

describe('isSettled', () => {
  it.each([
    NotificationEventType.STOCK_TRANSFER_CANCELLED,
    NotificationEventType.STOCK_TRANSFER_DISCREPANCY,
    NotificationEventType.STOCK_TRANSFER_RECEIVED,
  ])('keeps a held %s message in the summary (AUT-3555)', async (eventType) => {
    await expect(
      isSettled(db(), {
        tenantId: 'tenant-1',
        eventType,
        sourceEntityId: 'transfer-1',
        orderStatus: null,
      }),
    ).resolves.toBe(false);
  });

  const ask = (
    eventType: NotificationEventType,
    found: Parameters<typeof db>[0] = {},
    orderStatus: 'IN_PROGRESS' | 'COMPLETED' | 'INVOICED' = 'IN_PROGRESS',
  ) =>
    isSettled(db(found), {
      tenantId: 'tenant-1',
      eventType,
      sourceEntityId: 'source-1',
      orderStatus,
    });

  it.each([
    ['CUSTOMER_ESTIMATE_DECIDED', {}, 'IN_PROGRESS', false],
    ['CUSTOMER_ESTIMATE_DECIDED', {}, 'COMPLETED', true],
    ['WORKSHOP_ORDER_READY', {}, 'COMPLETED', false],
    ['WORKSHOP_ORDER_READY', {}, 'INVOICED', true],
    [
      'WORKSHOP_TASK_WAITING_CUSTOMER',
      { task: { status: 'WAITING_CUSTOMER' } },
      'IN_PROGRESS',
      false,
    ],
    [
      'WORKSHOP_TASK_WAITING_CUSTOMER',
      { task: { status: 'IN_PROGRESS' } },
      'IN_PROGRESS',
      true,
    ],
    [
      'WORKSHOP_PART_REQUESTED',
      { line: { part_execution_status: 'REQUESTED' } },
      'IN_PROGRESS',
      false,
    ],
    [
      'WORKSHOP_PART_REQUESTED',
      { line: { part_execution_status: 'STAGED' } },
      'IN_PROGRESS',
      true,
    ],
    ['WORKSHOP_PART_REQUESTED', {}, 'IN_PROGRESS', true],
    [
      'WORKSHOP_PARTS_READY',
      { task: { status: 'PAUSED' } },
      'IN_PROGRESS',
      false,
    ],
    [
      'WORKSHOP_FINDING_DECIDED',
      { task: { status: 'DONE' } },
      'IN_PROGRESS',
      true,
    ],
  ] as const)(
    '%s with %j on a %s order: %s',
    async (type, found, status, expected) => {
      await expect(ask(type, found, status)).resolves.toBe(expected);
    },
  );
});
