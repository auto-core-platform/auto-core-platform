import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTestTenant,
  runWithTenantContext,
  seedTestTenantMember,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/** AUT-3209: "Rückgängig" after a wrong start or completion of a mechanic task. */
describe('Mechanic task undo (e2e)', () => {
  let app: INestApplication;
  let db: PrismaService;
  let tenantId: string;
  let siteId: string;
  let mechanicId: string;
  let vehicleId: string;
  let customerId: string;
  let techUserId: string;
  let techToken: string;
  let officeToken: string;
  let officeUserId: string;
  let sequence = 0;

  const inTenant = <T>(run: () => Promise<T>) =>
    runWithTenantContext(tenantId, run);

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    db = app.get<PrismaService>(PrismaService);
    const auth = app.get<AuthService>(AuthService);

    ({ tenantId } = await createTestTenant(db, 'mech-undo'));
    siteId = await resolveTestMainSiteId(db, tenantId);

    await inTenant(async () => {
      const firebaseUid = `e2e-mech-undo-${Date.now()}`;
      const user = await db.user.create({
        data: { firebaseUid, email: `${firebaseUid}@workshop.local` },
      });
      techUserId = user.id;
      await seedTestTenantMember(db, {
        tenantId,
        userId: user.id,
        role: 'TECH',
      });
      await db.siteMembership.create({
        data: {
          tenant_id: tenantId,
          user_id: user.id,
          site_id: siteId,
          is_active: true,
        },
      });
      await db.user.update({
        where: { id: user.id },
        data: { active_site_id: siteId },
      });
      const claims = { sub: firebaseUid, email: user.email, tenantId };
      techToken = auth.createTestToken({ ...claims, role: 'TECH' });
      const officeUid = `${firebaseUid}-office`;
      const office = await db.user.create({
        data: { firebaseUid: officeUid, email: `${officeUid}@workshop.local` },
      });
      officeUserId = office.id;
      await seedTestTenantMember(db, {
        tenantId,
        userId: office.id,
        role: 'OWNER',
      });
      officeToken = auth.createTestToken({
        sub: officeUid,
        email: office.email,
        tenantId,
        role: 'OWNER',
      });
      const mechanic = await db.employee.create({
        data: {
          tenant_id: tenantId,
          name: 'Undo Mechanic',
          role: 'MECHANIC',
          is_active: true,
          user_id: user.id,
        },
      });
      mechanicId = mechanic.id;
      await db.attendanceEvent.create({
        data: {
          tenant_id: tenantId,
          employee_id: mechanicId,
          type: 'CLOCK_IN',
          source: 'SELF',
          occurred_at: new Date(Date.now() - 60_000),
        },
      });
      const customer = await db.customer.create({
        data: {
          tenant_id: tenantId,
          first_name: 'Undo',
          last_name: 'Customer',
          type: 'PRIVATE',
        },
      });
      customerId = customer.id;
      const vehicle = await db.vehicle.create({
        data: {
          tenant_id: tenantId,
          make: 'VW',
          model: 'Golf',
          year: 2020,
          vin: `VIN-UNDO-${Date.now()}`,
          customer_id: customerId,
        },
      });
      vehicleId = vehicle.id;
    });
  });

  afterEach(async () => {
    await inTenant(() =>
      db.laborEntry.updateMany({
        where: { tenant_id: tenantId, ended_at: null },
        data: { ended_at: new Date() },
      }),
    );
  });

  afterAll(async () => {
    if (tenantId) await cleanupTestTenantGraph(db, tenantId);
    await db.user.deleteMany({
      where: { id: { in: [techUserId, officeUserId].filter(Boolean) } },
    });
    await teardownTestApp(app, db);
  });

  async function createOrder(taskCount: number) {
    sequence += 1;
    return inTenant(async () => {
      const order = await db.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          order_number: `WO-UNDO-${Date.now()}-${sequence}`,
          customer_id: customerId,
          vehicle_id: vehicleId,
          mechanic_id: mechanicId,
          status: 'INTAKE',
        },
      });
      const taskIds: string[] = [];
      for (let index = 0; index < taskCount; index += 1) {
        const task = await db.workshopTask.create({
          data: {
            tenant_id: tenantId,
            workshop_order_id: order.id,
            title: `Task ${index + 1}`,
            sequence: index + 1,
          },
        });
        taskIds.push(task.id);
      }
      return { orderId: order.id, taskIds };
    });
  }

  const post = (taskId: string, path: string, body?: object, token?: string) =>
    request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskId}/${path}`)
      .set('Authorization', `Bearer ${token ?? techToken}`)
      .send(body);

  const undo = (taskId: string, action: 'START' | 'COMPLETE') =>
    post(taskId, 'undo', { action });

  const state = (orderId: string, taskIds: string[]) =>
    inTenant(async () => {
      const order = await db.workshopOrder.findFirstOrThrow({
        where: { id: orderId, tenant_id: tenantId },
      });
      const tasks = await db.workshopTask.findMany({
        where: { tenant_id: tenantId, workshop_order_id: orderId },
      });
      const entries = await db.laborEntry.findMany({
        where: { tenant_id: tenantId, workshop_task_id: { in: taskIds } },
        orderBy: { started_at: 'asc' },
      });
      return {
        order: order.status,
        tasks: taskIds.map((id) => tasks.find((t) => t.id === id)?.status),
        entries,
      };
    });

  it('WHEN a wrong start is undone THEN the time is discarded and task and order are as before', async () => {
    const { orderId, taskIds } = await createOrder(1);
    await post(taskIds[0], 'start').expect(200);

    const res = await undo(taskIds[0], 'START').expect(200);

    expect(res.body.taskStatus).toBe('NOT_STARTED');
    expect(res.body.hasOpenLaborEntry).toBe(false);
    await expect(state(orderId, taskIds)).resolves.toEqual({
      order: 'INTAKE',
      tasks: ['NOT_STARTED'],
      entries: [],
    });
    const log = await inTenant(() =>
      db.auditLog.findMany({
        where: {
          tenant_id: tenantId,
          entity_type: 'WorkshopTask',
          entity_id: taskIds[0],
          source: { in: ['mechanic.task.action', 'mechanic.task.undo'] },
        },
        orderBy: { occurred_at: 'asc' },
      }),
    );
    expect(log.map((row) => row.source)).toEqual([
      'mechanic.task.action',
      'mechanic.task.undo',
    ]);
    // A second tap finds nothing left to take back.
    const again = await undo(taskIds[0], 'START').expect(409);
    expect(again.body.code).toBe('MECHANIC_UNDO_NOT_POSSIBLE');
  });

  it('WHEN a wrong switch is undone THEN the earlier time runs on at its task', async () => {
    const first = await createOrder(1);
    const second = await createOrder(1);
    await post(first.taskIds[0], 'start').expect(200);
    await post(second.taskIds[0], 'switch', {
      previousPauseReason: 'WAITING_PARTS',
    }).expect(200);

    await undo(second.taskIds[0], 'START').expect(200);

    const before = await state(first.orderId, first.taskIds);
    expect(before.tasks).toEqual(['IN_PROGRESS']);
    expect(before.entries).toEqual([
      expect.objectContaining({ ended_at: null, pause_reason: null }),
    ]);
    await expect(state(second.orderId, second.taskIds)).resolves.toEqual({
      order: 'INTAKE',
      tasks: ['NOT_STARTED'],
      entries: [],
    });
  });

  it('WHEN the earlier car was fetched in between THEN the switch stays', async () => {
    const first = await createOrder(1);
    const second = await createOrder(1);
    await post(first.taskIds[0], 'start').expect(200);
    await post(second.taskIds[0], 'switch', {
      previousPauseReason: 'WAITING_PARTS',
    }).expect(200);
    await inTenant(() =>
      db.workshopOrder.updateMany({
        where: { id: first.orderId, tenant_id: tenantId },
        data: { car_with_customer_since: new Date() },
      }),
    );

    const res = await undo(second.taskIds[0], 'START').expect(409);

    expect(res.body.code).toBe('MECHANIC_UNDO_NOT_POSSIBLE');
    await expect(state(second.orderId, second.taskIds)).resolves.toMatchObject({
      tasks: ['IN_PROGRESS'],
    });
  });

  it('WHEN the office stopped the earlier work in between THEN no time runs on it again (AUT-3202)', async () => {
    const first = await createOrder(1);
    const second = await createOrder(1);
    await post(first.taskIds[0], 'start').expect(200);
    await post(second.taskIds[0], 'switch', {
      previousPauseReason: 'WAITING_PARTS',
    }).expect(200);
    await inTenant(() =>
      db.workshopOrder.updateMany({
        where: { id: first.orderId, tenant_id: tenantId },
        data: { status: 'COMPLETED', aborted_at: new Date() },
      }),
    );

    const res = await undo(second.taskIds[0], 'START').expect(409);

    expect(res.body.code).toBe('MECHANIC_UNDO_NOT_POSSIBLE');
    const stopped = await state(first.orderId, first.taskIds);
    expect(stopped.entries.map((entry) => entry.ended_at)).not.toContain(null);
  });

  it('WHEN a second task was started by mistake THEN the order stays in progress', async () => {
    const { orderId, taskIds } = await createOrder(2);
    await post(taskIds[0], 'start').expect(200);
    await post(taskIds[0], 'pause', { pauseReason: 'OTHER' }).expect(200);
    await post(taskIds[1], 'start').expect(200);

    await undo(taskIds[1], 'START').expect(200);

    const after = await state(orderId, taskIds);
    expect(after.order).toBe('IN_PROGRESS');
    expect(after.tasks).toEqual(['PAUSED', 'NOT_STARTED']);
    expect(after.entries).toHaveLength(1);
  });

  it('WHEN the completion of the last task is undone THEN task and order open again and the time runs on', async () => {
    const { orderId, taskIds } = await createOrder(1);
    await post(taskIds[0], 'start').expect(200);
    await post(taskIds[0], 'complete').expect(200);
    await expect(state(orderId, taskIds)).resolves.toMatchObject({
      order: 'COMPLETED',
      tasks: ['DONE'],
    });

    const res = await undo(taskIds[0], 'COMPLETE').expect(200);

    expect(res.body.taskStatus).toBe('IN_PROGRESS');
    expect(res.body.hasOpenLaborEntry).toBe(true);
    const after = await state(orderId, taskIds);
    expect(after.order).toBe('IN_PROGRESS');
    expect(after.entries).toEqual([
      expect.objectContaining({ ended_at: null }),
    ]);
  });

  it('WHEN a completion is undone while another time runs THEN it is refused and nothing changes', async () => {
    const first = await createOrder(1);
    const second = await createOrder(1);
    await post(first.taskIds[0], 'start').expect(200);
    await post(first.taskIds[0], 'complete').expect(200);
    await post(second.taskIds[0], 'start').expect(200);

    const res = await undo(first.taskIds[0], 'COMPLETE').expect(409);

    expect(res.body.code).toBe('LABOR_ENTRY_ALREADY_OPEN');
    await expect(state(first.orderId, first.taskIds)).resolves.toMatchObject({
      order: 'COMPLETED',
      tasks: ['DONE'],
    });
  });

  it('WHEN the mechanic clocked out after completing THEN undo is refused and nothing changes', async () => {
    const { orderId, taskIds } = await createOrder(1);
    await post(taskIds[0], 'start').expect(200);
    await post(taskIds[0], 'complete').expect(200);
    const punch = (type: 'CLOCK_IN' | 'CLOCK_OUT') =>
      inTenant(() =>
        db.attendanceEvent.create({
          data: {
            tenant_id: tenantId,
            employee_id: mechanicId,
            type,
            source: 'SELF',
            occurred_at: new Date(),
          },
        }),
      );
    await punch('CLOCK_OUT');

    const res = await undo(taskIds[0], 'COMPLETE');
    await punch('CLOCK_IN');

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('MECHANIC_ATTENDANCE_REQUIRED');
    const after = await state(orderId, taskIds);
    expect(after).toMatchObject({ order: 'COMPLETED', tasks: ['DONE'] });
    expect(after.entries).toEqual([
      expect.objectContaining({ ended_at: expect.any(Date) }),
    ]);
  });

  it('WHEN the order is invoiced or the customer was informed THEN undo is locked', async () => {
    const invoiced = await createOrder(1);
    await post(invoiced.taskIds[0], 'start').expect(200);
    await post(invoiced.taskIds[0], 'complete').expect(200);
    await inTenant(() =>
      db.workshopOrder.updateMany({
        where: { id: invoiced.orderId, tenant_id: tenantId },
        data: { status: 'INVOICED' },
      }),
    );
    const afterInvoice = await undo(invoiced.taskIds[0], 'COMPLETE').expect(
      409,
    );
    expect(afterInvoice.body.code).toBe('MECHANIC_UNDO_LOCKED');

    const informed = await createOrder(1);
    await post(informed.taskIds[0], 'start').expect(200);
    await post(informed.taskIds[0], 'complete').expect(200);
    await inTenant(() =>
      db.notificationOutbox.create({
        data: {
          tenant_id: tenantId,
          event_type: 'WORKSHOP_ORDER_READY',
          idempotency_key: `undo-${informed.orderId}`,
          channel: 'EMAIL',
          recipient_kind: 'CUSTOMER',
          workshop_order_id: informed.orderId,
        },
      }),
    );
    const afterNotice = await undo(informed.taskIds[0], 'COMPLETE').expect(409);
    expect(afterNotice.body.code).toBe('MECHANIC_UNDO_LOCKED');
    await expect(
      state(informed.orderId, informed.taskIds),
    ).resolves.toMatchObject({ order: 'COMPLETED', tasks: ['DONE'] });
  });

  it('WHEN a completion released a planned campaign notice THEN undo plans it on the order again', async () => {
    const { orderId, taskIds } = await createOrder(1);
    const notice = await inTenant(() =>
      db.vehicleNotice.create({
        data: {
          tenant_id: tenantId,
          vehicle_id: vehicleId,
          type: 'RECALL',
          title: 'Recall without its task',
          resolved_workshop_order_id: orderId,
        },
      }),
    );
    const planned = () =>
      inTenant(() =>
        db.vehicleNotice.findFirstOrThrow({
          where: { id: notice.id, tenant_id: tenantId },
        }),
      );
    await post(taskIds[0], 'start').expect(200);
    await post(taskIds[0], 'complete').expect(200);
    expect((await planned()).resolved_workshop_order_id).toBeNull();

    await undo(taskIds[0], 'COMPLETE').expect(200);

    expect(await planned()).toMatchObject({
      status: 'OPEN',
      resolved_workshop_order_id: orderId,
    });
  });

  it('WHEN the completion booked a vehicle cost THEN undo is locked', async () => {
    const { orderId, taskIds } = await createOrder(1);
    await post(taskIds[0], 'start').expect(200);
    await post(taskIds[0], 'complete').expect(200);
    await inTenant(() =>
      db.vehicleLedgerEntry.create({
        data: {
          tenant_id: tenantId,
          vehicle_id: vehicleId,
          workshop_order_id: orderId,
          entry_type: 'WORKSHOP_COST',
          amount: 10,
          posting_date: new Date(),
        },
      }),
    );

    const res = await undo(taskIds[0], 'COMPLETE').expect(409);

    expect(res.body.code).toBe('MECHANIC_UNDO_LOCKED');
  });

  it('WHEN the undo comes too late THEN it is refused', async () => {
    const { orderId, taskIds } = await createOrder(1);
    await post(taskIds[0], 'start').expect(200);
    const later = Date.now() + 60_000;
    const clock = jest.spyOn(Date, 'now').mockReturnValue(later);

    const res = await undo(taskIds[0], 'START').expect(409);
    clock.mockRestore();

    expect(res.body.code).toBe('MECHANIC_UNDO_EXPIRED');
    await expect(state(orderId, taskIds)).resolves.toMatchObject({
      tasks: ['IN_PROGRESS'],
    });
  });

  it('WHEN a non-mechanic calls undo THEN 403, and a bad action is 400', async () => {
    const { taskIds } = await createOrder(1);
    await post(taskIds[0], 'undo', { action: 'START' }, officeToken).expect(
      403,
    );
    await post(taskIds[0], 'undo', { action: 'PAUSE' }).expect(400);
  });
});
