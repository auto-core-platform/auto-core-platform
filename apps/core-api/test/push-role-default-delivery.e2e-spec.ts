import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { MechanicMediaStorage } from '../src/mechanic/mechanic-media.storage.js';
import { signNotificationTaskPayload } from '../src/notifications/notification-task.payload.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  PushMessagingGateway,
  type PushSendOutcome,
  type PushSendTarget,
} from '../src/push/push-messaging.gateway.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  seedTestEmployee,
  seedTestTenantMember,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const SECRET = 'push-role-delivery-secret';

class FakePushGateway extends PushMessagingGateway {
  sent: PushSendTarget[][] = [];

  sendEach(targets: PushSendTarget[]): Promise<PushSendOutcome[]> {
    this.sent.push(targets);
    return Promise.resolve(
      targets.map((target) => ({ deviceId: target.deviceId, ok: true })),
    );
  }
}

/** AUT-3502: the role default counts when a push is sent, not only on the settings page. */
describe('Push role default at delivery (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenant: TestTenantResult;
  let adminHeader: string;
  let advisorHeader: string;
  let advisorUserId: string;
  let mechanicHeader: string;
  let taskId: string;
  const gateway = new FakePushGateway();
  const saved: Record<string, string | undefined> = {};

  const api = () => request(app.getHttpServer());
  const db = () => createTenantAwarePrisma(basePrisma, tenant.tenantId);

  async function createUser(siteId: string, role: 'TECH' | 'SALES') {
    const id = randomUUID();
    const user = await basePrisma.user.create({
      data: {
        firebaseUid: `e2e-push-rd-${id}`,
        email: `push-rd-${id}@example.com`,
      },
    });
    await seedTestTenantMember(basePrisma, {
      tenantId: tenant.tenantId,
      userId: user.id,
      role,
    });
    await db().siteMembership.create({
      data: {
        tenant_id: tenant.tenantId,
        user_id: user.id,
        site_id: siteId,
        is_active: true,
      },
    });
    const header = `Bearer ${app.get(AuthService).createTestToken({
      sub: user.firebaseUid as string,
      email: user.email,
      tenantId: tenant.tenantId,
      role,
    })}`;
    return { userId: user.id, header };
  }

  const setAdvisorDefault = (enabledEvents: string[]) =>
    api()
      .put('/api/v1/push/role-defaults/SERVICE_ADVISOR')
      .set('Authorization', adminHeader)
      .send({ enabledEvents })
      .expect(200);

  /** The mechanic requests a part; returns the queued push row of that request. */
  async function requestPart(itemNo: string) {
    const line = await api()
      .post(`/api/mechanic/tasks/${taskId}/parts`)
      .set('Authorization', mechanicHeader)
      .send({ itemNo, description: 'Brake pads', qty: 1 })
      .expect(201);
    return db().notificationOutbox.findFirstOrThrow({
      where: {
        tenant_id: tenant.tenantId,
        channel: 'PUSH',
        source_entity_id: line.body.id,
      },
    });
  }

  async function deliver(outboxId: string) {
    const task = { outboxId, tenantId: tenant.tenantId };
    await api()
      .post(`/api/notifications/outbox/${outboxId}/worker`)
      .set('x-cloud-tasks-secret', SECRET)
      .set('x-tenant-id', tenant.tenantId)
      .send(signNotificationTaskPayload(task, SECRET))
      .expect(204);
    return db().notificationOutbox.findFirstOrThrow({
      where: { id: outboxId, tenant_id: tenant.tenantId },
    });
  }

  beforeAll(async () => {
    for (const key of [
      'CLOUD_TASKS_WORKER_SECRET',
      'NOTIFICATION_EMAIL_MODE',
      'PUSH_ENABLED',
      'WORKSHOP_MEDIA_BUCKET',
    ]) {
      saved[key] = process.env[key];
    }
    process.env.WORKSHOP_MEDIA_BUCKET = 'test-workshop-media-bucket';
    app = await createE2eApp((builder) =>
      builder
        .overrideProvider(PushMessagingGateway)
        .useValue(gateway)
        .overrideProvider(MechanicMediaStorage)
        .useValue({
          createPresignedUpload: jest.fn(),
          ensureBucketExists: jest.fn(),
        }),
    );
    process.env.CLOUD_TASKS_WORKER_SECRET = SECRET;
    process.env.NOTIFICATION_EMAIL_MODE = 'fake';
    process.env.PUSH_ENABLED = 'true';
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'push-rd');
    adminHeader = `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`;
    const siteId = await resolveTestMainSiteId(basePrisma, tenant.tenantId);

    const advisor = await createUser(siteId, 'SALES');
    advisorUserId = advisor.userId;
    advisorHeader = advisor.header;
    await seedTestEmployee(db(), {
      tenantId: tenant.tenantId,
      name: 'Push RD Advisor',
      role: 'SERVICE_ADVISOR',
      userId: advisor.userId,
    });
    await api()
      .post('/api/v1/me/push/devices')
      .set('Authorization', advisorHeader)
      .send({ token: `t-${randomUUID()}`, platform: 'DESKTOP' })
      .expect(201);

    const mechanicUser = await createUser(siteId, 'TECH');
    mechanicHeader = mechanicUser.header;
    const mechanic = await seedTestEmployee(db(), {
      tenantId: tenant.tenantId,
      name: 'Push RD Mechanic',
      role: 'MECHANIC',
      userId: mechanicUser.userId,
    });
    const customer = await db().customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: 'E2E',
        last_name: 'PushRoleDefault',
        type: 'PRIVATE',
      },
    });
    const vehicle = await db().vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        make: 'Audi',
        model: 'A4',
        year: 2021,
        vin: `VIN-PUSH-RD-${randomUUID()}`,
        customer_id: customer.id,
      },
    });
    const order = await db().workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        order_number: `WO-PUSH-RD-${Date.now()}`,
        customer_id: customer.id,
        vehicle_id: vehicle.id,
        mechanic_id: mechanic.id,
        odometer: 90000,
        fuel_level: 50,
        status: 'INTAKE',
      },
    });
    const task = await db().workshopTask.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_order_id: order.id,
        title: 'Brake inspection',
        sequence: 1,
        status: 'NOT_STARTED',
      },
    });
    taskId = task.id;
    // A part request needs a clocked-in mechanic and a started task.
    await db().attendanceEvent.create({
      data: {
        tenant_id: tenant.tenantId,
        employee_id: mechanic.id,
        type: 'CLOCK_IN',
        source: 'SELF',
        occurred_at: new Date(Date.now() - 60_000),
      },
    });
    await api()
      .post(`/api/mechanic/tasks/${taskId}/start`)
      .set('Authorization', mechanicHeader)
      .expect(200);
  });

  afterAll(async () => {
    for (const key of Object.keys(saved)) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    if (tenant) {
      await db().notificationOutbox.deleteMany({});
      await db().pushDevice.deleteMany({});
      await db().pushPreference.deleteMany({});
      await db().pushRoleDefault.deleteMany({});
      await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    }
    await teardownTestApp(app, basePrisma);
  });

  it('sends a part request to an advisor who never chose, from the role default', async () => {
    await setAdvisorDefault(['WORKSHOP_PART_REQUESTED']);
    const queued = await requestPart('RD-DEFAULT');
    expect(queued.recipient_user_id).toBe(advisorUserId);

    const team = await api()
      .get('/api/v1/push/team')
      .set('Authorization', adminHeader)
      .expect(200);
    expect(team.body).toContainEqual(
      expect.objectContaining({
        name: 'Push RD Advisor',
        activeEvents: ['WORKSHOP_PART_REQUESTED'],
        source: 'ROLE_DEFAULT',
      }),
    );

    const delivered = await deliver(queued.id);

    expect(delivered).toMatchObject({
      status: 'ACCEPTED',
      suppressed_reason: null,
    });
    expect(gateway.sent).toHaveLength(1);
  });

  it('suppresses a queued push when the default was emptied before sending', async () => {
    await setAdvisorDefault(['WORKSHOP_PART_REQUESTED']);
    const queued = await requestPart('RD-EMPTIED');
    await setAdvisorDefault([]);

    await expect(deliver(queued.id)).resolves.toMatchObject({
      status: 'SUPPRESSED',
      suppressed_reason: 'EVENT_NOT_ENABLED',
    });
  });

  it('lets a personal "everything off" win over the role default', async () => {
    await setAdvisorDefault(['WORKSHOP_PART_REQUESTED']);
    const queued = await requestPart('RD-OFF');
    await api()
      .put('/api/v1/me/push/preferences')
      .set('Authorization', advisorHeader)
      .send({ enabledEvents: [], quietStartMin: null, quietEndMin: null })
      .expect(200);

    await expect(deliver(queued.id)).resolves.toMatchObject({
      status: 'SUPPRESSED',
      suppressed_reason: 'EVENT_NOT_ENABLED',
    });
  });
});
