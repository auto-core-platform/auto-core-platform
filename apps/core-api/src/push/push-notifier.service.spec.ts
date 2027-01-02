import { describe, expect, it, vi } from 'vitest';
import { NotificationEventType } from '@prisma/client';
import { PushNotifierService } from './push-notifier.service.js';

const event = {
  tenantId: 'tenant-1',
  siteId: 'site-1',
  workshopOrderId: 'order-1',
  eventType: NotificationEventType.CUSTOMER_ESTIMATE_DECIDED,
  occurrenceId: 'event-1',
  payload: { decision: 'APPROVED' } as const,
};

/** A transaction in which the given users opted in, are advisors and members of the site. */
function txWithRecipients(userIds: string[]) {
  const users = userIds.map((user_id) => ({ user_id }));
  return {
    pushPreference: { findMany: vi.fn().mockResolvedValue(users) },
    pushRoleDefault: { findMany: vi.fn().mockResolvedValue([]) },
    employee: { findMany: vi.fn().mockResolvedValue(users) },
    siteMembership: { findMany: vi.fn().mockResolvedValue(users) },
    workshopOrder: {
      findFirst: vi.fn().mockResolvedValue({
        service_advisor_id: null,
        site: { timezone: 'Europe/Vienna' },
      }),
    },
    pushDevice: { findFirst: vi.fn().mockResolvedValue(null) },
  } as never;
}

function setup(rows: Array<{ id: string; created: boolean }>) {
  const outbox = { enqueueInternalManyInTx: vi.fn().mockResolvedValue(rows) };
  const wakeUps = { enqueueWakeUp: vi.fn().mockResolvedValue(undefined) };
  const service = new PushNotifierService(outbox as never, wakeUps as never);
  return { service, outbox, wakeUps };
}

describe('PushNotifierService', () => {
  it('writes one PUSH row per recipient with a stable key, in the caller transaction, and returns the new ones', async () => {
    const { service, outbox } = setup([
      { id: 'r1', created: true },
      { id: 'r2', created: false },
    ]);
    const tx = txWithRecipients(['u1', 'u2']);
    const now = new Date('2026-10-28T12:00:00Z');

    await expect(service.enqueueInTx(tx, event, now)).resolves.toEqual(['r1']);

    expect(outbox.enqueueInternalManyInTx).toHaveBeenCalledWith(
      tx,
      [
        expect.objectContaining({
          tenantId: 'tenant-1',
          eventType: 'CUSTOMER_ESTIMATE_DECIDED',
          occurrenceId: 'event-1',
          channel: 'PUSH',
          recipientKind: 'INTERNAL_TEAM',
          recipientKey: 'user:u1',
          recipientUserId: 'u1',
          workshopOrderId: 'order-1',
          payload: { decision: 'APPROVED' },
        }),
        expect.objectContaining({
          recipientKey: 'user:u2',
          recipientUserId: 'u2',
        }),
      ],
      now,
    );
  });

  it('writes one PUSH row per active OWNER and ADMIN of the tenant for an operational alert', async () => {
    const { service, outbox } = setup([
      { id: 'r1', created: true },
      { id: 'r2', created: true },
    ]);
    const findMany = vi
      .fn()
      .mockResolvedValue([{ user_id: 'owner-1' }, { user_id: 'admin-1' }]);
    const tx = { tenantMember: { findMany } } as never;
    const now = new Date('2026-10-28T12:00:00Z');

    await expect(
      service.enqueueTenantAdminsInTx(
        tx,
        {
          tenantId: 'tenant-1',
          eventType: NotificationEventType.AUTOSIGN_CONNECTION_PAUSED,
          occurrenceId: 'conn-1:t',
          sourceEntityType: 'AutosignConnection',
          sourceEntityId: 'conn-1',
        },
        now,
      ),
    ).resolves.toEqual(['r1', 'r2']);

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          is_active: true,
          AND: [
            {
              OR: [
                { is_owner: true },
                {
                  roleAssignments: {
                    some: {
                      site_id: null,
                      role: { system_key: { in: ['ADMIN'] }, is_active: true },
                    },
                  },
                },
              ],
            },
            { is_demo: false },
          ],
        },
      }),
    );
    expect(outbox.enqueueInternalManyInTx).toHaveBeenCalledWith(
      tx,
      [
        expect.objectContaining({
          channel: 'PUSH',
          recipientKey: 'user:owner-1',
          recipientUserId: 'owner-1',
          eventType: 'AUTOSIGN_CONNECTION_PAUSED',
        }),
        expect.objectContaining({
          recipientKey: 'user:admin-1',
          recipientUserId: 'admin-1',
        }),
      ],
      now,
    );
  });

  it('writes nothing when no one is a recipient', async () => {
    const { service, outbox } = setup([]);

    await expect(
      service.enqueueInTx(txWithRecipients([]), event),
    ).resolves.toEqual([]);
    expect(outbox.enqueueInternalManyInTx).toHaveBeenCalledWith(
      expect.anything(),
      [],
      expect.any(Date),
    );
  });

  it('wakes the worker once per new row, and a failed wake-up never throws', async () => {
    const { service, wakeUps } = setup([]);
    wakeUps.enqueueWakeUp.mockRejectedValueOnce(new Error('queue down'));

    await expect(
      service.wakeUp('tenant-1', ['r1', 'r2']),
    ).resolves.toBeUndefined();

    expect(wakeUps.enqueueWakeUp).toHaveBeenCalledWith({
      outboxId: 'r1',
      tenantId: 'tenant-1',
    });
    expect(wakeUps.enqueueWakeUp).toHaveBeenCalledWith({
      outboxId: 'r2',
      tenantId: 'tenant-1',
    });
  });
});
