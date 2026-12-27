import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { NotificationEventType } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { RequestContextService } from '../src/common/services/request-context.service.js';
import { NotificationOutboxWorkerService } from '../src/notifications/notification-outbox-worker.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import type { PushData } from '../src/push/push-message.js';
import {
  PushMessagingGateway,
  type PushSendOutcome,
  type PushSendTarget,
} from '../src/push/push-messaging.gateway.js';
import { PushNotifierService } from '../src/push/push-notifier.service.js';
import { minutesOfDayInZone } from '../src/push/push-quiet-hours.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestTenant,
  resolveTestMainSiteId,
  seedTestEmployee,
  seedTestTenantMember,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

class FakePushGateway extends PushMessagingGateway {
  sent: PushData[] = [];

  sendEach(
    targets: PushSendTarget[],
    message: PushData,
  ): Promise<PushSendOutcome[]> {
    this.sent.push(message);
    return Promise.resolve(
      targets.map((target) => ({ deviceId: target.deviceId, ok: true })),
    );
  }
}

const MINUTE = 60_000;
const DAY = 24 * 60;

/** AUT-3505: messages of the quiet hours arrive after them, as one summary. The sender runs at chosen times. */
describe('Push quiet hours (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenant: TestTenantResult;
  let siteId: string;
  let userId: string;
  let header: string;
  let customerId: string;
  let vehicleId: string;
  const gateway = new FakePushGateway();
  const saved = process.env.PUSH_ENABLED;

  const api = () => request(app.getHttpServer());
  const db = () => createTenantAwarePrisma(basePrisma, tenant.tenantId);

  /** An order with one task that waits for the customer, and its queued push. */
  async function waitingCustomerPush() {
    const order = await db().workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        order_number: `WO-QH-${randomUUID()}`,
        customer_id: customerId,
        vehicle_id: vehicleId,
        odometer: 90000,
        fuel_level: 50,
        status: 'IN_PROGRESS',
      },
    });
    const task = await db().workshopTask.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_order_id: order.id,
        title: 'Brake inspection',
        sequence: 1,
        status: 'WAITING_CUSTOMER',
      },
    });
    const [outboxId] = await db().$transaction((tx) =>
      app.get(PushNotifierService).enqueueUserInTx(tx, {
        tenantId: tenant.tenantId,
        userId,
        eventType: NotificationEventType.WORKSHOP_TASK_WAITING_CUSTOMER,
        occurrenceId: randomUUID(),
        workshopOrderId: order.id,
        sourceEntityType: 'WorkshopTask',
        sourceEntityId: task.id,
      }),
    );
    return { outboxId, taskId: task.id, orderId: order.id };
  }

  const read = (id: string) =>
    db().notificationOutbox.findFirstOrThrow({
      where: { id, tenant_id: tenant.tenantId },
    });

  async function deliverAt(outboxId: string, now: Date) {
    await app
      .get(RequestContextService)
      .runAsWorker(
        tenant.tenantId,
        () =>
          app
            .get(NotificationOutboxWorkerService)
            .deliver(outboxId, tenant.tenantId, now),
        { workerId: 'push-quiet-hours-e2e' },
      );
    return read(outboxId);
  }

  /** Quiet from five minutes before `now` for two hours, on the site clock. */
  async function setQuietAround(now: Date) {
    const minute = minutesOfDayInZone(now, 'Europe/Vienna');
    await api()
      .put('/api/v1/me/push/preferences')
      .set('Authorization', header)
      .send({
        enabledEvents: ['WORKSHOP_TASK_WAITING_CUSTOMER'],
        quietStartMin: (minute - 5 + DAY) % DAY,
        quietEndMin: (minute + 115) % DAY,
      })
      .expect(200);
  }

  const digests = () =>
    db().notificationOutbox.findMany({
      where: {
        tenant_id: tenant.tenantId,
        event_type: 'PUSH_QUIET_DIGEST',
        status: 'PENDING',
      },
    });

  beforeAll(async () => {
    app = await createE2eApp((builder) =>
      builder.overrideProvider(PushMessagingGateway).useValue(gateway),
    );
    process.env.PUSH_ENABLED = 'true';
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'push-qh');
    siteId = await resolveTestMainSiteId(basePrisma, tenant.tenantId);
    await db().site.update({
      where: { id: siteId },
      data: { timezone: 'Europe/Vienna' },
    });

    const id = randomUUID();
    const user = await basePrisma.user.create({
      data: {
        firebaseUid: `e2e-push-qh-${id}`,
        email: `push-qh-${id}@example.com`,
      },
    });
    userId = user.id;
    await seedTestTenantMember(basePrisma, {
      tenantId: tenant.tenantId,
      userId,
      role: 'SALES',
    });
    await db().siteMembership.create({
      data: {
        tenant_id: tenant.tenantId,
        user_id: userId,
        site_id: siteId,
        is_active: true,
      },
    });
    header = `Bearer ${app.get(AuthService).createTestToken({
      sub: user.firebaseUid as string,
      email: user.email,
      tenantId: tenant.tenantId,
      role: 'SALES',
    })}`;
    await seedTestEmployee(db(), {
      tenantId: tenant.tenantId,
      name: 'Push QH Advisor',
      role: 'SERVICE_ADVISOR',
      userId,
    });
    await api()
      .post('/api/v1/me/push/devices')
      .set('Authorization', header)
      .send({ token: `t-${randomUUID()}`, platform: 'DESKTOP' })
      .expect(201);
    customerId = (
      await db().customer.create({
        data: {
          tenant_id: tenant.tenantId,
          first_name: 'E2E',
          last_name: 'QuietHours',
          type: 'PRIVATE',
        },
      })
    ).id;
    vehicleId = (
      await db().vehicle.create({
        data: {
          tenant_id: tenant.tenantId,
          make: 'Audi',
          model: 'A4',
          year: 2021,
          vin: `VIN-PUSH-QH-${randomUUID()}`,
          customer_id: customerId,
        },
      })
    ).id;
  });

  afterAll(async () => {
    if (saved === undefined) delete process.env.PUSH_ENABLED;
    else process.env.PUSH_ENABLED = saved;
    if (tenant) {
      await db().notificationOutbox.deleteMany({});
      await db().pushDevice.deleteMany({});
      await db().pushPreference.deleteMany({});
      await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    }
    await teardownTestApp(app, basePrisma);
  });

  it('sends at once before the quiet hours', async () => {
    const push = await waitingCustomerPush();
    const now = new Date();
    await setQuietAround(new Date(now.getTime() + 30 * MINUTE));
    const sentBefore = gateway.sent.length;

    await expect(deliverAt(push.outboxId, now)).resolves.toMatchObject({
      status: 'ACCEPTED',
    });
    expect(gateway.sent).toHaveLength(sentBefore + 1);
  });

  it('holds during the quiet hours and sends one summary of the open items after them', async () => {
    const first = await waitingCustomerPush();
    const second = await waitingCustomerPush();
    const done = await waitingCustomerPush();
    const during = new Date(Date.now() + 30 * MINUTE);
    await setQuietAround(during);
    const sentBefore = gateway.sent.length;
    for (const push of [first, second, done]) {
      await expect(deliverAt(push.outboxId, during)).resolves.toMatchObject({
        status: 'SUPPRESSED',
        suppressed_reason: 'QUIET_HOURS_HELD',
      });
    }
    expect(gateway.sent).toHaveLength(sentBefore);
    const queued = await digests();
    expect(queued).toHaveLength(1);
    await db().workshopTask.update({
      where: { id: done.taskId },
      data: { status: 'IN_PROGRESS' },
    });

    const sent = await deliverAt(queued[0].id, queued[0].next_attempt_at);

    expect(sent.status).toBe('ACCEPTED');
    expect(gateway.sent).toHaveLength(sentBefore + 1);
    expect(gateway.sent[sentBefore]).toMatchObject({
      eventType: 'PUSH_QUIET_DIGEST',
      body: '2 Aufgaben warten auf den Kunden',
    });
    await expect(read(first.outboxId)).resolves.toMatchObject({
      suppressed_reason: `QUIET_HOURS_DIGEST:${queued[0].id}`,
    });
  });

  it('sends no summary when everything held is settled', async () => {
    const push = await waitingCustomerPush();
    // Other quiet hours than above, so this one gets its own summary row.
    const during = new Date(Date.now() + 45 * MINUTE);
    await setQuietAround(during);
    await deliverAt(push.outboxId, during);
    const [queued] = await digests();
    await db().workshopOrder.update({
      where: { id: push.orderId },
      data: { status: 'CANCELLED' },
    });
    const sentBefore = gateway.sent.length;

    await expect(
      deliverAt(queued.id, queued.next_attempt_at),
    ).resolves.toMatchObject({
      status: 'SUPPRESSED',
      suppressed_reason: 'NOTHING_OPEN',
    });
    expect(gateway.sent).toHaveLength(sentBefore);
  });
});
