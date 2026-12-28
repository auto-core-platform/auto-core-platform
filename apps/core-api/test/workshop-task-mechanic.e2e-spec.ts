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
  resolveTestMainSiteId,
  runWithTenantContext,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/** AUT-4739: the office chooses the mechanic per task on the order page. */
describe('Workshop task mechanic (e2e)', () => {
  let app: INestApplication;
  let db: PrismaService;
  let tenantId: string;
  let foreignTenantId: string;
  let siteId: string;
  let customerId: string;
  let vehicleId: string;
  let officeToken: string;
  let techAToken: string;
  let techBToken: string;
  let mechanicA: string;
  let mechanicB: string;
  let inactiveMechanic: string;
  let foreignMechanic: string;
  const userIds: string[] = [];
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

    ({ tenantId } = await createTestTenant(db, 'task-mechanic'));
    ({ tenantId: foreignTenantId } = await createTestTenant(
      db,
      'task-mechanic-foreign',
    ));
    siteId = await resolveTestMainSiteId(db, tenantId);
    foreignMechanic = await runWithTenantContext(foreignTenantId, async () => {
      const employee = await db.employee.create({
        data: {
          tenant_id: foreignTenantId,
          name: 'Foreign Mechanic',
          role: 'MECHANIC',
          is_active: true,
        },
      });
      return employee.id;
    });

    await inTenant(async () => {
      const seedUser = async (label: string, role: 'OWNER' | 'TECH') => {
        const firebaseUid = `e2e-task-mech-${label}-${Date.now()}`;
        const user = await db.user.create({
          data: { firebaseUid, email: `${firebaseUid}@workshop.local` },
        });
        userIds.push(user.id);
        await seedTestTenantMember(db, { tenantId, userId: user.id, role });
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
        return {
          userId: user.id,
          token: auth.createTestToken({
            sub: firebaseUid,
            email: user.email,
            tenantId,
            role,
          }),
        };
      };
      const office = await seedUser('office', 'OWNER');
      officeToken = office.token;
      const seedMechanic = async (name: string, userId?: string) =>
        (
          await db.employee.create({
            data: {
              tenant_id: tenantId,
              name,
              role: 'MECHANIC',
              is_active: true,
              ...(userId && { user_id: userId }),
            },
          })
        ).id;
      const techA = await seedUser('a', 'TECH');
      const techB = await seedUser('b', 'TECH');
      techAToken = techA.token;
      techBToken = techB.token;
      mechanicA = await seedMechanic('Anna Electric', techA.userId);
      mechanicB = await seedMechanic('Bernd Brakes', techB.userId);
      inactiveMechanic = await seedMechanic('Ina Gone');
      await db.employee.update({
        where: { id: inactiveMechanic },
        data: { is_active: false },
      });
      const customer = await db.customer.create({
        data: {
          tenant_id: tenantId,
          first_name: 'Task',
          last_name: 'Mechanic',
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
          vin: `VIN-TASKMECH-${Date.now()}`,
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
    if (foreignTenantId) await cleanupTestTenantGraph(db, foreignTenantId);
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await teardownTestApp(app, db);
  });

  async function createOrder() {
    sequence += 1;
    return inTenant(async () => {
      const order = await db.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          order_number: `WO-TM-${Date.now()}-${sequence}`,
          customer_id: customerId,
          vehicle_id: vehicleId,
          mechanic_id: mechanicA,
          status: 'INTAKE',
        },
      });
      const taskIds: string[] = [];
      for (const title of ['Electrics', 'Brakes']) {
        const task = await db.workshopTask.create({
          data: {
            tenant_id: tenantId,
            workshop_order_id: order.id,
            title,
            sequence: taskIds.length + 1,
          },
        });
        taskIds.push(task.id);
      }
      return { orderId: order.id, taskIds };
    });
  }

  const patchTask = (
    orderId: string,
    taskId: string,
    body: object,
    token = officeToken,
  ) =>
    request(app.getHttpServer())
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const queueTaskIds = async (token: string, ids: string[]) => {
    const res = await request(app.getHttpServer())
      .get('/api/mechanic/queue')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const text = JSON.stringify(res.body);
    return ids.filter((id) => text.includes(id));
  };

  const ownMechanic = async (taskId: string) =>
    (
      await inTenant(() =>
        db.workshopTask.findFirstOrThrow({
          where: { id: taskId, tenant_id: tenantId },
        }),
      )
    ).mechanic_id;

  const startTime = (taskId: string, employeeId: string) =>
    inTenant(async () => {
      await db.workshopTask.updateMany({
        where: { id: taskId, tenant_id: tenantId },
        data: { status: 'IN_PROGRESS' },
      });
      return db.laborEntry.create({
        data: {
          tenant_id: tenantId,
          workshop_task_id: taskId,
          employee_id: employeeId,
          started_at: new Date(Date.now() - 60_000),
        },
      });
    });

  const entryById = (id: string) =>
    inTenant(() =>
      db.laborEntry.findFirstOrThrow({
        where: { id, tenant_id: tenantId },
      }),
    );

  it('WHEN two tasks of one order get two mechanics THEN the API returns both and each sees the own task in the queue', async () => {
    const { orderId, taskIds } = await createOrder();

    const res = await patchTask(orderId, taskIds[1], {
      mechanicId: mechanicB,
    }).expect(200);

    const tasks = res.body.tasks as Array<{
      id: string;
      mechanic_id: string | null;
    }>;
    expect(taskIds.map((id) => tasks.find((t) => t.id === id))).toEqual([
      expect.objectContaining({ mechanic_id: null }),
      expect.objectContaining({ mechanic_id: mechanicB }),
    ]);
    await expect(queueTaskIds(techAToken, taskIds)).resolves.toEqual([
      taskIds[0],
    ]);
    await expect(queueTaskIds(techBToken, taskIds)).resolves.toEqual([
      taskIds[1],
    ]);
    const log = await inTenant(() =>
      db.auditLog.findMany({
        where: {
          tenant_id: tenantId,
          entity_type: 'WorkshopTask',
          entity_id: taskIds[1],
          action: 'UPDATE',
        },
      }),
    );
    expect(log.map((row) => row.after)).toContainEqual(
      expect.objectContaining({ mechanic_id: mechanicB }),
    );
  });

  it('WHEN "like the order" is chosen THEN the own mechanic is removed and the order mechanic has the task again', async () => {
    const { orderId, taskIds } = await createOrder();
    await patchTask(orderId, taskIds[1], { mechanicId: mechanicB }).expect(200);

    await patchTask(orderId, taskIds[1], { mechanicId: null }).expect(200);

    await expect(ownMechanic(taskIds[1])).resolves.toBeNull();
    await expect(queueTaskIds(techAToken, taskIds)).resolves.toEqual(taskIds);
    await expect(queueTaskIds(techBToken, taskIds)).resolves.toEqual([]);
  });

  it('WHEN the order mechanic changes THEN a task with an own mechanic keeps it', async () => {
    const { orderId, taskIds } = await createOrder();
    await patchTask(orderId, taskIds[0], { mechanicId: mechanicA }).expect(200);

    await request(app.getHttpServer())
      .patch('/api/workshop/board/assign')
      .set('Authorization', `Bearer ${officeToken}`)
      .send({ orderId, mechanicId: mechanicB })
      .expect(200);

    await expect(ownMechanic(taskIds[0])).resolves.toBe(mechanicA);
  });

  it('WHEN time is running THEN the change is refused until the office ends it, and the booked time stays', async () => {
    const { orderId, taskIds } = await createOrder();
    const entry = await startTime(taskIds[0], mechanicA);

    const refused = await patchTask(orderId, taskIds[0], {
      mechanicId: mechanicB,
    }).expect(409);

    expect(refused.body).toMatchObject({
      code: 'WORKSHOP_TASK_LABOR_RUNNING',
      mechanicName: 'Anna Electric',
    });
    await expect(ownMechanic(taskIds[0])).resolves.toBeNull();
    await expect(entryById(entry.id)).resolves.toMatchObject({
      ended_at: null,
    });

    await patchTask(orderId, taskIds[0], {
      mechanicId: mechanicB,
      endOpenLabor: true,
    }).expect(200);

    await expect(ownMechanic(taskIds[0])).resolves.toBe(mechanicB);
    const ended = await entryById(entry.id);
    expect(ended.employee_id).toBe(mechanicA);
    expect(ended.ended_at).not.toBeNull();
  });

  it('WHEN the running mechanic stays the one who does the task THEN nothing is asked and the time keeps running', async () => {
    const { orderId, taskIds } = await createOrder();
    const entry = await startTime(taskIds[0], mechanicA);

    await patchTask(orderId, taskIds[0], { mechanicId: mechanicA }).expect(200);

    await expect(entryById(entry.id)).resolves.toMatchObject({
      ended_at: null,
    });
  });

  it('WHEN the employee is inactive or of another tenant THEN the change is refused', async () => {
    const { orderId, taskIds } = await createOrder();

    const inactive = await patchTask(orderId, taskIds[0], {
      mechanicId: inactiveMechanic,
    }).expect(404);
    expect(inactive.body.code).toBe('WORKSHOP_BOARD_MECHANIC_INACTIVE');
    const foreign = await patchTask(orderId, taskIds[0], {
      mechanicId: foreignMechanic,
    }).expect(404);
    expect(foreign.body.code).toBe('WORKSHOP_BOARD_MECHANIC_NOT_FOUND');
    await expect(ownMechanic(taskIds[0])).resolves.toBeNull();
  });

  it('WHEN a mechanic tries to change who does a task THEN 403', async () => {
    const { orderId, taskIds } = await createOrder();

    await patchTask(
      orderId,
      taskIds[0],
      { mechanicId: mechanicB },
      techAToken,
    ).expect(403);

    await expect(ownMechanic(taskIds[0])).resolves.toBeNull();
  });

  it.each(['INVOICED', 'CANCELLED'] as const)(
    'WHEN the order is %s THEN the mechanic of a task cannot change',
    async (status) => {
      const { orderId, taskIds } = await createOrder();
      await inTenant(() =>
        db.workshopOrder.updateMany({
          where: { id: orderId, tenant_id: tenantId },
          data: { status },
        }),
      );

      const res = await patchTask(orderId, taskIds[0], {
        mechanicId: mechanicB,
      });

      expect([400, 409]).toContain(res.status);
      await expect(ownMechanic(taskIds[0])).resolves.toBeNull();
    },
  );
});
