import { describe, expect, it, vi } from 'vitest';
import { NotificationEventType } from '@prisma/client';
import {
  PushDeliveryService,
  type PushOutboxRow,
} from './push-delivery.service.js';
import {
  PushMessagingGateway,
  type PushSendOutcome,
  type PushSendTarget,
} from './push-messaging.gateway.js';
import { PUSH_DATA_KEYS, type PushData } from './push-message.js';

const NOW = new Date('2026-12-01T12:00:00.000Z'); // 13:00 in Vienna
const ENV_ON = { PUSH_ENABLED: 'true' } as NodeJS.ProcessEnv;

const row = (overrides: Partial<PushOutboxRow> = {}): PushOutboxRow => ({
  outboxId: 'outbox-1',
  tenantId: 'tenant-1',
  eventType: NotificationEventType.CUSTOMER_ESTIMATE_DECIDED,
  recipientUserId: 'user-1',
  workshopOrderId: 'order-1',
  payload: { decision: 'APPROVED' },
  createdAt: new Date(NOW.getTime() - 60_000),
  ...overrides,
});

class FakeGateway extends PushMessagingGateway {
  sent: Array<{ targets: PushSendTarget[]; message: PushData }> = [];
  outcome: (targets: PushSendTarget[]) => PushSendOutcome[] = (targets) =>
    targets.map((target) => ({ deviceId: target.deviceId, ok: true }));

  sendEach(targets: PushSendTarget[], message: PushData) {
    this.sent.push({ targets, message });
    return Promise.resolve(this.outcome(targets));
  }
}

function setup() {
  const prisma = {
    workshopOrder: {
      findFirst: vi
        .fn()
        .mockResolvedValue({ order_number: 'WO-2026-0007', site_id: 'site-1' }),
    },
    pushPreference: {
      findFirst: vi.fn().mockResolvedValue({
        enabled_events: [NotificationEventType.CUSTOMER_ESTIMATE_DECIDED],
        quiet_start_min: null,
        quiet_end_min: null,
      }),
    },
    employee: {
      findFirst: vi.fn().mockResolvedValue({ role: 'SERVICE_ADVISOR' }),
    },
    pushRoleDefault: { findFirst: vi.fn().mockResolvedValue(null) },
    pushDevice: {
      findMany: vi.fn().mockResolvedValue([
        { id: 'device-1', fcm_token: 'token-1' },
        { id: 'device-2', fcm_token: 'token-2' },
      ]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const systemPrisma = {
    tenantMember: {
      findFirst: vi.fn().mockResolvedValue({ id: 'member-1' }),
    },
    siteMembership: {
      findMany: vi
        .fn()
        .mockResolvedValue([
          { site: { id: 'site-1', timezone: 'Europe/Vienna' } },
        ]),
    },
    user: { findFirst: vi.fn().mockResolvedValue({ locale: null }) },
    tenant: {
      findFirst: vi.fn().mockResolvedValue({ default_locale: 'de' }),
    },
  };
  const gateway = new FakeGateway();
  const service = new PushDeliveryService(
    prisma as never,
    systemPrisma as never,
    gateway,
  );
  return { service, prisma, systemPrisma, gateway };
}

describe('PushDeliveryService', () => {
  it('sends nothing while the kill switch is off', async () => {
    const { service, gateway, prisma } = setup();

    await expect(service.deliver(row(), NOW, {})).resolves.toEqual({
      kind: 'suppressed',
      reason: 'PUSH_DISABLED',
    });
    await expect(
      service.deliver(row(), NOW, { PUSH_ENABLED: 'yes' }),
    ).resolves.toEqual({ kind: 'suppressed', reason: 'PUSH_DISABLED' });

    expect(gateway.sent).toHaveLength(0);
    expect(prisma.pushDevice.findMany).not.toHaveBeenCalled();
  });

  it('suppresses a push older than one hour and sends one just inside it', async () => {
    const { service, gateway } = setup();

    await expect(
      service.deliver(
        row({ createdAt: new Date(NOW.getTime() - 60 * 60 * 1000 - 1) }),
        NOW,
        ENV_ON,
      ),
    ).resolves.toEqual({ kind: 'suppressed', reason: 'STALE' });
    await expect(
      service.deliver(
        row({ createdAt: new Date(NOW.getTime() - 60 * 60 * 1000) }),
        NOW,
        ENV_ON,
      ),
    ).resolves.toMatchObject({ kind: 'accepted' });
    expect(gateway.sent).toHaveLength(1);
  });

  it('fails a row that has no recipient', async () => {
    const { service } = setup();
    await expect(
      service.deliver(row({ recipientUserId: null }), NOW, ENV_ON),
    ).resolves.toMatchObject({ kind: 'failed', code: 'RECIPIENT_MISSING' });
  });

  describe('a stock transfer push (AUT-3555)', () => {
    const transferRow = row({
      eventType: NotificationEventType.STOCK_TRANSFER_CANCELLED,
      workshopOrderId: null,
      payload: {
        transferId: 't-1',
        transferNumber: 'TR-2026-0001',
        siteId: 'site-1',
      },
    });

    function transferSetup(membership: { id: string } | null) {
      const context = setup();
      context.prisma.pushPreference.findFirst.mockResolvedValue({
        enabled_events: [NotificationEventType.STOCK_TRANSFER_CANCELLED],
        quiet_start_min: null,
        quiet_end_min: null,
      });
      const findFirst = vi.fn().mockResolvedValue(membership);
      Object.assign(context.systemPrisma.siteMembership, { findFirst });
      return { ...context, findFirst };
    }

    it('reaches someone who still works at the source site', async () => {
      const { service, gateway, findFirst } = transferSetup({ id: 'm-1' });

      await expect(
        service.deliver(transferRow, NOW, ENV_ON),
      ).resolves.toMatchObject({ kind: 'accepted' });

      expect(findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            user_id: 'user-1',
            site_id: 'site-1',
          }),
        }),
      );
      expect(gateway.sent[0].message.body).toBe('Umlagerung TR-2026-0001');
    });

    it('is suppressed for someone who left the site', async () => {
      const { service, gateway } = transferSetup(null);

      await expect(service.deliver(transferRow, NOW, ENV_ON)).resolves.toEqual({
        kind: 'suppressed',
        reason: 'RECIPIENT_NOT_ELIGIBLE',
      });
      expect(gateway.sent).toHaveLength(0);
    });
  });

  it('suppresses when the recipient is no longer an active member, or no longer of the order site', async () => {
    const left = setup();
    left.systemPrisma.tenantMember.findFirst.mockResolvedValue(null);
    await expect(left.service.deliver(row(), NOW, ENV_ON)).resolves.toEqual({
      kind: 'suppressed',
      reason: 'RECIPIENT_NOT_ELIGIBLE',
    });

    const moved = setup();
    moved.systemPrisma.siteMembership.findMany.mockResolvedValue([]);
    moved.prisma.workshopOrder.findFirst.mockResolvedValue(null);
    await expect(moved.service.deliver(row(), NOW, ENV_ON)).resolves.toEqual({
      kind: 'suppressed',
      reason: 'RECIPIENT_NOT_ELIGIBLE',
    });
    expect(left.gateway.sent).toHaveLength(0);
    expect(moved.gateway.sent).toHaveLength(0);
  });

  it('suppresses an event the user did not switch on, or without any preference', async () => {
    const off = setup();
    off.prisma.pushPreference.findFirst.mockResolvedValue({
      enabled_events: [NotificationEventType.WORKSHOP_ORDER_READY],
      quiet_start_min: null,
      quiet_end_min: null,
    });
    await expect(off.service.deliver(row(), NOW, ENV_ON)).resolves.toEqual({
      kind: 'suppressed',
      reason: 'EVENT_NOT_ENABLED',
    });

    const none = setup();
    none.prisma.pushPreference.findFirst.mockResolvedValue(null);
    await expect(none.service.deliver(row(), NOW, ENV_ON)).resolves.toEqual({
      kind: 'suppressed',
      reason: 'EVENT_NOT_ENABLED',
    });
  });

  it('sends an event of the role default to someone who never chose (AUT-3502)', async () => {
    const { service, prisma } = setup();
    prisma.pushPreference.findFirst.mockResolvedValue(null);
    prisma.pushRoleDefault.findFirst.mockResolvedValue({
      enabled_events: [NotificationEventType.CUSTOMER_ESTIMATE_DECIDED],
    });

    await expect(service.deliver(row(), NOW, ENV_ON)).resolves.toMatchObject({
      kind: 'accepted',
    });
    expect(prisma.employee.findFirst).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', user_id: 'user-1', is_active: true },
      select: { role: true },
    });
    expect(prisma.pushRoleDefault.findFirst).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', role: 'SERVICE_ADVISOR' },
      select: { enabled_events: true },
    });
  });

  it('lets a personal "everything off" win over the role default (AUT-3502)', async () => {
    const { service, prisma } = setup();
    prisma.pushPreference.findFirst.mockResolvedValue({
      customized: true,
      enabled_events: [],
      quiet_start_min: null,
      quiet_end_min: null,
    });
    prisma.pushRoleDefault.findFirst.mockResolvedValue({
      enabled_events: [NotificationEventType.CUSTOMER_ESTIMATE_DECIDED],
    });

    await expect(service.deliver(row(), NOW, ENV_ON)).resolves.toEqual({
      kind: 'suppressed',
      reason: 'EVENT_NOT_ENABLED',
    });
  });

  it('lets the role default replace a stored choice that is not personal (AUT-3502)', async () => {
    const { service, prisma } = setup();
    prisma.pushRoleDefault.findFirst.mockResolvedValue({ enabled_events: [] });

    await expect(service.deliver(row(), NOW, ENV_ON)).resolves.toEqual({
      kind: 'suppressed',
      reason: 'EVENT_NOT_ENABLED',
    });
  });

  it('has no role default to apply without an active employee (AUT-3502)', async () => {
    const { service, prisma } = setup();
    prisma.pushPreference.findFirst.mockResolvedValue(null);
    prisma.employee.findFirst.mockResolvedValue(null);

    await expect(service.deliver(row(), NOW, ENV_ON)).resolves.toEqual({
      kind: 'suppressed',
      reason: 'EVENT_NOT_ENABLED',
    });
    expect(prisma.pushRoleDefault.findFirst).not.toHaveBeenCalled();
  });

  it('holds a push inside quiet hours of the site time zone until they end', async () => {
    const { service, prisma, gateway } = setup();
    prisma.pushPreference.findFirst.mockResolvedValue({
      enabled_events: [NotificationEventType.CUSTOMER_ESTIMATE_DECIDED],
      quiet_start_min: 22 * 60,
      quiet_end_min: 6 * 60,
    });

    // 23:30 UTC is 00:30 in Vienna: quiet.
    await expect(
      service.deliver(
        row({ createdAt: new Date('2026-12-01T23:25:00.000Z') }),
        new Date('2026-12-01T23:30:00.000Z'),
        ENV_ON,
      ),
    ).resolves.toEqual({
      kind: 'held',
      // 06:00 in Vienna.
      until: new Date('2026-12-02T05:00:00.000Z'),
      timeZone: 'Europe/Vienna',
    });
    // 12:00 UTC is 13:00 in Vienna: not quiet.
    await expect(service.deliver(row(), NOW, ENV_ON)).resolves.toMatchObject({
      kind: 'accepted',
    });
    expect(gateway.sent).toHaveLength(1);
  });

  it('sends a test push regardless of the event choice and the quiet hours', async () => {
    const { service, prisma, gateway } = setup();
    prisma.pushPreference.findFirst.mockResolvedValue({
      enabled_events: [],
      quiet_start_min: 0,
      quiet_end_min: 1439,
    });

    const outcome = await service.deliver(
      row({
        eventType: NotificationEventType.PUSH_TEST,
        workshopOrderId: null,
        payload: null,
      }),
      NOW,
      ENV_ON,
    );

    expect(outcome).toEqual({ kind: 'accepted', acceptedDevices: 2 });
    expect(gateway.sent[0].message).toMatchObject({
      title: 'Testbenachrichtigung',
      eventType: 'PUSH_TEST',
    });
    expect(prisma.pushPreference.findFirst).not.toHaveBeenCalled();
  });

  it('sends an autosign connection alert to an admin regardless of the event choice and the quiet hours', async () => {
    const { service, prisma, gateway } = setup();
    prisma.pushPreference.findFirst.mockResolvedValue({
      enabled_events: [],
      quiet_start_min: 0,
      quiet_end_min: 1439,
    });

    const outcome = await service.deliver(
      row({
        eventType: NotificationEventType.AUTOSIGN_CONNECTION_PAUSED,
        workshopOrderId: null,
        payload: null,
      }),
      NOW,
      ENV_ON,
    );

    expect(outcome).toEqual({ kind: 'accepted', acceptedDevices: 2 });
    expect(gateway.sent[0].message).toMatchObject({
      title: 'autosign-Verbindung unterbrochen',
      eventType: 'AUTOSIGN_CONNECTION_PAUSED',
      url: '/settings',
    });
    expect(prisma.pushPreference.findFirst).not.toHaveBeenCalled();
  });

  it('suppresses when the user has no active device', async () => {
    const { service, prisma } = setup();
    prisma.pushDevice.findMany.mockResolvedValue([]);
    await expect(service.deliver(row(), NOW, ENV_ON)).resolves.toEqual({
      kind: 'suppressed',
      reason: 'NO_DEVICE',
    });
  });

  it('is accepted when one device accepts, and revokes the device that is unregistered', async () => {
    const { service, prisma, gateway } = setup();
    gateway.outcome = (targets) => [
      { deviceId: targets[0].deviceId, ok: true },
      {
        deviceId: targets[1].deviceId,
        ok: false,
        kind: 'unregistered',
        code: 'messaging/registration-token-not-registered',
      },
    ];

    await expect(service.deliver(row(), NOW, ENV_ON)).resolves.toEqual({
      kind: 'accepted',
      acceptedDevices: 1,
    });
    expect(prisma.pushDevice.updateMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        id: { in: ['device-2'] },
        revoked_at: null,
      },
      data: { revoked_at: expect.any(Date), revoked_reason: 'UNREGISTERED' },
    });
  });

  it('retries when no device accepted and the failure is transient', async () => {
    const { service, prisma, gateway } = setup();
    gateway.outcome = (targets) =>
      targets.map((target) => ({
        deviceId: target.deviceId,
        ok: false as const,
        kind: 'transient' as const,
        code: 'messaging/server-unavailable',
      }));

    await expect(service.deliver(row(), NOW, ENV_ON)).resolves.toMatchObject({
      kind: 'retry',
      code: 'PUSH_PROVIDER_UNAVAILABLE',
    });
    expect(prisma.pushDevice.updateMany).not.toHaveBeenCalled();
  });

  it('revokes an invalid-argument device only when another device accepted the same message', async () => {
    const { service, prisma, gateway } = setup();
    gateway.outcome = (targets) => [
      { deviceId: targets[0].deviceId, ok: true },
      {
        deviceId: targets[1].deviceId,
        ok: false,
        kind: 'invalid-argument',
        code: 'messaging/invalid-argument',
      },
    ];

    await expect(service.deliver(row(), NOW, ENV_ON)).resolves.toMatchObject({
      kind: 'accepted',
    });
    expect(prisma.pushDevice.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: { in: ['device-2'] } }),
      }),
    );
  });

  it('stays accepted when revoking the unregistered device fails, so the accepted message is not sent again', async () => {
    const { service, prisma, gateway } = setup();
    gateway.outcome = (targets) => [
      { deviceId: targets[0].deviceId, ok: true },
      {
        deviceId: targets[1].deviceId,
        ok: false,
        kind: 'unregistered',
        code: 'messaging/registration-token-not-registered',
      },
    ];
    prisma.pushDevice.updateMany.mockRejectedValue(new Error('db down'));

    await expect(service.deliver(row(), NOW, ENV_ON)).resolves.toEqual({
      kind: 'accepted',
      acceptedDevices: 1,
    });
    expect(prisma.pushDevice.updateMany).toHaveBeenCalledTimes(1);
  });

  it('retries and revokes nothing when one device answers invalid-argument and another is unavailable', async () => {
    const { service, prisma, gateway } = setup();
    gateway.outcome = (targets) => [
      {
        deviceId: targets[0].deviceId,
        ok: false,
        kind: 'invalid-argument',
        code: 'messaging/invalid-argument',
      },
      {
        deviceId: targets[1].deviceId,
        ok: false,
        kind: 'transient',
        code: 'messaging/server-unavailable',
      },
    ];

    await expect(service.deliver(row(), NOW, ENV_ON)).resolves.toMatchObject({
      kind: 'retry',
      code: 'PUSH_PROVIDER_UNAVAILABLE',
    });
    expect(prisma.pushDevice.updateMany).not.toHaveBeenCalled();
  });

  it('fails the row and revokes nothing when every device answers invalid-argument', async () => {
    const { service, prisma, gateway } = setup();
    gateway.outcome = (targets) =>
      targets.map((target) => ({
        deviceId: target.deviceId,
        ok: false as const,
        kind: 'invalid-argument' as const,
        code: 'messaging/invalid-argument',
      }));

    await expect(service.deliver(row(), NOW, ENV_ON)).resolves.toMatchObject({
      kind: 'failed',
      code: 'PUSH_MESSAGE_REJECTED',
    });
    expect(prisma.pushDevice.updateMany).not.toHaveBeenCalled();
  });

  it('suppresses with no device left when every token was dead', async () => {
    const { service, prisma, gateway } = setup();
    gateway.outcome = (targets) =>
      targets.map((target) => ({
        deviceId: target.deviceId,
        ok: false as const,
        kind: 'unregistered' as const,
        code: 'messaging/registration-token-not-registered',
      }));

    await expect(service.deliver(row(), NOW, ENV_ON)).resolves.toEqual({
      kind: 'suppressed',
      reason: 'NO_DEVICE',
    });
    expect(prisma.pushDevice.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: { in: ['device-1', 'device-2'] },
        }),
      }),
    );
  });

  it('sends a localized message with only the allowlisted keys, in the language of the recipient', async () => {
    const { service, systemPrisma, gateway } = setup();
    systemPrisma.user.findFirst.mockResolvedValue({ locale: 'en' });

    await service.deliver(row(), NOW, ENV_ON);

    const { message, targets } = gateway.sent[0];
    expect(message).toEqual({
      title: 'Estimate ordered',
      body: 'Order WO-2026-0007',
      eventType: 'CUSTOMER_ESTIMATE_DECIDED',
      orderId: 'order-1',
      url: '/workshop/orders/order-1?pushTenant=tenant-1&pushSite=site-1',
      tag: 'CUSTOMER_ESTIMATE_DECIDED:order-1',
    });
    for (const key of Object.keys(message)) {
      expect(PUSH_DATA_KEYS).toContain(key);
    }
    expect(targets).toEqual([
      { deviceId: 'device-1', token: 'token-1' },
      { deviceId: 'device-2', token: 'token-2' },
    ]);
  });

  it('scopes every lookup to the tenant of the row', async () => {
    const { service, prisma, systemPrisma } = setup();

    await service.deliver(row(), NOW, ENV_ON);

    expect(prisma.pushPreference.findFirst).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', user_id: 'user-1' },
    });
    expect(prisma.pushDevice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 'tenant-1', user_id: 'user-1', revoked_at: null },
      }),
    );
    expect(systemPrisma.tenantMember.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: 'tenant-1' }),
      }),
    );
    expect(systemPrisma.siteMembership.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          user_id: 'user-1',
          is_active: true,
        }),
      }),
    );
    expect(prisma.workshopOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'order-1',
          tenant_id: 'tenant-1',
          site_id: { in: ['site-1'] },
        },
      }),
    );
  });

  describe('the digest after quiet hours (AUT-3505)', () => {
    const digest = () =>
      row({
        outboxId: 'digest-1',
        eventType: NotificationEventType.PUSH_QUIET_DIGEST,
        workshopOrderId: null,
        payload: { timeZone: 'Europe/Vienna' },
        // Queued the evening before: the 1 hour cut-off must not drop it.
        createdAt: new Date(NOW.getTime() - 14 * 60 * 60 * 1000),
      });
    const held = (
      id: string,
      eventType: NotificationEventType,
      source = id,
    ) => ({
      id,
      event_type: eventType,
      workshop_order_id: 'order-1',
      source_entity_id: source,
      payload: { decision: 'APPROVED' },
    });

    function setupDigest(rows: ReturnType<typeof held>[]) {
      const base = setup();
      const notificationOutbox = {
        updateMany: vi.fn().mockResolvedValue({ count: rows.length }),
        findMany: vi.fn().mockResolvedValue(rows),
      };
      Object.assign(base.prisma, {
        notificationOutbox,
        workshopTask: {
          findFirst: vi
            .fn()
            .mockResolvedValue({ status: 'WAITING_CUSTOMER' }),
        },
      });
      base.prisma.pushPreference.findFirst.mockResolvedValue({
        enabled_events: [
          NotificationEventType.CUSTOMER_ESTIMATE_DECIDED,
          NotificationEventType.WORKSHOP_TASK_WAITING_CUSTOMER,
        ],
        quiet_start_min: 18 * 60,
        quiet_end_min: 7 * 60,
      });
      return { ...base, notificationOutbox };
    }

    it('sends one message that counts the open events', async () => {
      const { service, gateway } = setupDigest([
        held('a', NotificationEventType.CUSTOMER_ESTIMATE_DECIDED),
        held('b', NotificationEventType.CUSTOMER_ESTIMATE_DECIDED),
        held('c', NotificationEventType.WORKSHOP_TASK_WAITING_CUSTOMER, 't'),
        held('d', NotificationEventType.WORKSHOP_TASK_WAITING_CUSTOMER, 't'),
        held('e', NotificationEventType.WORKSHOP_PART_REQUESTED),
      ]);

      await expect(
        service.deliver(digest(), NOW, ENV_ON),
      ).resolves.toMatchObject({ kind: 'accepted' });

      expect(gateway.sent).toHaveLength(1);
      expect(gateway.sent[0].message).toEqual({
        title: 'Aus Ihrer Ruhezeit',
        body: '2 Kostenvoranschläge entschieden, 1 Aufgabe wartet auf den Kunden',
        eventType: 'PUSH_QUIET_DIGEST',
        tag: 'PUSH_QUIET_DIGEST',
        url: '/?pushTenant=tenant-1',
      });
    });

    it('counts two finding answers on one task separately', async () => {
      const answer = (id: string, decision: 'APPROVED' | 'DECLINED') => ({
        ...held(id, NotificationEventType.WORKSHOP_FINDING_DECIDED, 'task-1'),
        payload: { decision, taskId: 'task-1' },
      });
      const { service, prisma, gateway } = setupDigest([
        answer('a', 'DECLINED'),
        answer('b', 'APPROVED'),
      ]);
      prisma.pushPreference.findFirst.mockResolvedValue({
        enabled_events: [NotificationEventType.WORKSHOP_FINDING_DECIDED],
        quiet_start_min: 18 * 60,
        quiet_end_min: 7 * 60,
      });

      await service.deliver(digest(), NOW, ENV_ON);

      expect(gateway.sent[0].message.body).toBe('2 Befunde beantwortet');
    });

    it('sends a single open message as itself, with its order link', async () => {
      const { service, gateway } = setupDigest([
        held('a', NotificationEventType.CUSTOMER_ESTIMATE_DECIDED),
      ]);

      await service.deliver(digest(), NOW, ENV_ON);

      expect(gateway.sent[0].message).toMatchObject({
        title: 'Kostenvoranschlag beauftragt',
        url: '/workshop/orders/order-1?pushTenant=tenant-1&pushSite=site-1',
      });
    });

    it('sends nothing when every held message is settled', async () => {
      const { service, prisma, gateway } = setupDigest([
        held('a', NotificationEventType.CUSTOMER_ESTIMATE_DECIDED),
      ]);
      prisma.workshopOrder.findFirst.mockResolvedValue({
        order_number: 'WO-1',
        site_id: 'site-1',
        status: 'INVOICED',
      });

      await expect(service.deliver(digest(), NOW, ENV_ON)).resolves.toEqual({
        kind: 'suppressed',
        reason: 'NOTHING_OPEN',
      });
      expect(gateway.sent).toHaveLength(0);
    });

    it('waits, without taking anything, while the user is quiet again', async () => {
      const { service, notificationOutbox } = setupDigest([]);

      await expect(
        service.deliver(digest(), new Date('2026-12-01T21:00:00.000Z'), ENV_ON),
      ).resolves.toEqual({
        kind: 'deferred',
        until: new Date('2026-12-02T06:00:00.000Z'),
      });
      expect(notificationOutbox.updateMany).not.toHaveBeenCalled();
    });

    it('takes nothing for a user who left the tenant', async () => {
      const { service, systemPrisma, notificationOutbox } = setupDigest([]);
      systemPrisma.tenantMember.findFirst.mockResolvedValue(null);

      await expect(service.deliver(digest(), NOW, ENV_ON)).resolves.toEqual({
        kind: 'suppressed',
        reason: 'RECIPIENT_NOT_ELIGIBLE',
      });
      expect(notificationOutbox.updateMany).not.toHaveBeenCalled();
    });
  });
});
