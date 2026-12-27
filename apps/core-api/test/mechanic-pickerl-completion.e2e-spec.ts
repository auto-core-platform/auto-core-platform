import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createPickerlTaskAndInspection,
  PICKERL_TEMPLATE_CODE,
} from '../src/workshop/workshop-pickerl.helpers.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
  seedTestEmployee,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/** AUT-3190: a §57a task is completed only with every point answered and every defect noted, on both routes. */
describe('§57a task completion rule (e2e)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let siteId: string;
  let mechanicId: string;
  let mechanicUserId: string;
  let techToken: string;
  let adminToken: string;
  let customerId: string;
  let vehicleId: string;
  let sequence = 0;

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    base = app.get(PrismaService);
    const auth = app.get(AuthService);
    const tenant = await createTestTenant(base, 'mech-57a');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(base, tenantId);
    siteId = await resolveTestMainSiteId(base, tenantId);
    adminToken = `Bearer ${createTestAuthToken(auth, tenant)}`;
    techToken = await createMemberBearer(base, auth, tenant, 'TECH');

    await runWithTenantContext(tenantId, async () => {
      const user = await prisma.user.findFirstOrThrow({
        where: { memberships: { some: { tenant_id: tenantId, role: 'TECH' } } },
      });
      mechanicUserId = user.id;
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenantId,
          user_id: user.id,
          site_id: siteId,
          is_active: true,
        },
      });
      await prisma.user.update({
        where: { id: user.id },
        data: { active_site_id: siteId },
      });
      const mechanic = await seedTestEmployee(prisma, {
        tenantId,
        name: 'E2E Mechanic',
        role: 'MECHANIC',
        userId: user.id,
      });
      mechanicId = mechanic.id;
      const customer = await prisma.customer.create({
        data: {
          tenant_id: tenantId,
          first_name: 'E2E',
          last_name: 'Pickerl',
          type: 'PRIVATE',
        },
      });
      customerId = customer.id;
      const vehicle = await prisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          make: 'VW',
          model: 'Golf',
          year: 2019,
          vin: `VIN-57A-${Date.now()}`,
          customer_id: customer.id,
        },
      });
      vehicleId = vehicle.id;
      await prisma.inspectionTemplate.create({
        data: {
          tenant_id: tenantId,
          code: PICKERL_TEMPLATE_CODE,
          title: '§57a Vorbereitung',
          version: 1,
          is_active: true,
          items: {
            create: ['Bremsen', 'Lenkung', 'Beleuchtung'].map((label, i) => ({
              code: label.toUpperCase(),
              label,
              response_type: 'PASS_FAIL' as const,
              sort_order: i + 1,
              is_active: true,
            })),
          },
        },
      });
    });
  });

  afterAll(async () => {
    if (tenantId) await cleanupTestTenantGraph(base, tenantId);
    if (mechanicUserId) {
      await base.user.deleteMany({ where: { id: mechanicUserId } });
    }
    await teardownTestApp(app, base);
  });

  async function seedPickerlOrder() {
    sequence += 1;
    return runWithTenantContext(tenantId, async () => {
      const order = await prisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          order_number: `WO-57A-${sequence}`,
          customer_id: customerId,
          vehicle_id: vehicleId,
          mechanic_id: mechanicId,
          odometer: 80000,
          fuel_level: 60,
          status: 'IN_PROGRESS',
        },
      });
      const task = await prisma.$transaction((tx) =>
        createPickerlTaskAndInspection(tx, tenantId, order.id),
      );
      const items = await prisma.workshopInspectionItem.findMany({
        where: {
          tenant_id: tenantId,
          workshop_inspection: { workshop_task_id: task.id },
        },
        orderBy: { label_snapshot: 'asc' },
      });
      return {
        orderId: order.id,
        taskId: task.id,
        itemIds: items.map((i) => i.id),
      };
    });
  }

  const answer = (
    taskId: string,
    items: Array<{ id: string; passed: boolean; notes?: string }>,
  ) =>
    request(app.getHttpServer())
      .patch(`/api/mechanic/tasks/${taskId}/checklist`)
      .set('Authorization', techToken)
      .send({ items })
      .expect(200);

  const complete = (taskId: string) =>
    request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskId}/complete`)
      .set('Authorization', techToken);

  const officeDone = (orderId: string, taskId: string) =>
    request(app.getHttpServer())
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
      .set('Authorization', adminToken)
      .send({ status: 'DONE' });

  const statuses = (orderId: string, taskId: string) =>
    runWithTenantContext(tenantId, async () => ({
      order: (
        await prisma.workshopOrder.findFirstOrThrow({
          where: { id: orderId, tenant_id: tenantId },
        })
      ).status,
      task: (
        await prisma.workshopTask.findFirstOrThrow({
          where: { id: taskId, tenant_id: tenantId },
        })
      ).status,
    }));

  it('refuses both routes while points are open and keeps order and task open', async () => {
    const { orderId, taskId, itemIds } = await seedPickerlOrder();
    await answer(taskId, [{ id: itemIds[0], passed: false }]);

    const mechanic = await complete(taskId).expect(409);
    expect(mechanic.body).toMatchObject({
      code: 'WORKSHOP_INSPECTION_ITEMS_OPEN',
      open: '2',
    });
    const office = await officeDone(orderId, taskId).expect(409);
    expect(office.body.code).toBe('WORKSHOP_INSPECTION_ITEMS_OPEN');
    expect(await statuses(orderId, taskId)).toEqual({
      order: 'IN_PROGRESS',
      task: 'NOT_STARTED',
    });
  });

  it('refuses both routes while a defect has no note', async () => {
    const { orderId, taskId, itemIds } = await seedPickerlOrder();
    await answer(taskId, [
      { id: itemIds[0], passed: false, notes: '  ' },
      { id: itemIds[1], passed: true },
      { id: itemIds[2], passed: true },
    ]);

    const mechanic = await complete(taskId).expect(409);
    expect(mechanic.body.code).toBe('WORKSHOP_INSPECTION_DEFECT_NOTE_MISSING');
    const office = await officeDone(orderId, taskId).expect(409);
    expect(office.body.code).toBe('WORKSHOP_INSPECTION_DEFECT_NOTE_MISSING');
  });

  it('completes the task and order once every point is answered and the defect noted', async () => {
    const { orderId, taskId, itemIds } = await seedPickerlOrder();
    await answer(taskId, [
      { id: itemIds[0], passed: false, notes: 'Beleuchtung hinten defekt' },
      { id: itemIds[1], passed: true },
      { id: itemIds[2], passed: true },
    ]);

    const res = await complete(taskId).expect(200);
    expect(res.body).toMatchObject({
      taskStatus: 'DONE',
      hasPickerlChecklist: true,
    });
    expect(await statuses(orderId, taskId)).toEqual({
      order: 'COMPLETED',
      task: 'DONE',
    });
  });

  const mechanicTask = (taskId: string, path = '') =>
    request(app.getHttpServer())
      .get(`/api/mechanic/tasks/${taskId}${path}`)
      .set('Authorization', techToken);

  const addChecklist = (taskId: string, token = techToken) =>
    request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskId}/checklist`)
      .set('Authorization', token);

  const officeOrder = (orderId: string) =>
    request(app.getHttpServer())
      .get(`/api/workshop/orders/${orderId}`)
      .set('Authorization', adminToken)
      .expect(200);

  const seedTask = (title: string, isPickerl: boolean) =>
    runWithTenantContext(tenantId, async () => {
      const { orderId } = await seedPickerlOrder();
      const task = await prisma.workshopTask.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: orderId,
          title,
          is_pickerl: isPickerl,
        },
      });
      return { orderId, taskId: task.id };
    });

  it('adds a §57a task with its checklist to a running order (AUT-3204)', async () => {
    const { orderId } = await seedPickerlOrder();

    const added = await request(app.getHttpServer())
      .post(`/api/workshop/orders/${orderId}/tasks`)
      .set('Authorization', adminToken)
      .send({ title: 'Jahresprüfung', isPickerl: true })
      .expect(201);

    expect(added.body.is_pickerl).toBe(true);
    const detail = await mechanicTask(added.body.id).expect(200);
    expect(detail.body).toMatchObject({
      isPickerlTask: true,
      hasPickerlChecklist: true,
    });
    const checklist = await mechanicTask(added.body.id, '/checklist').expect(
      200,
    );
    expect(checklist.body.items).toHaveLength(3);
    const order = await officeOrder(orderId);
    expect(order.body.tasks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: added.body.id,
          has_pickerl_checklist: true,
        }),
      ]),
    );
  });

  it('adds the missing checklist once, for the mechanic only (AUT-3204)', async () => {
    const { orderId, taskId } = await seedTask('§57a-Begutachtung', true);
    const before = await officeOrder(orderId);
    expect(before.body.tasks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: taskId, has_pickerl_checklist: false }),
      ]),
    );

    await addChecklist(taskId, adminToken).expect(403);
    const first = await addChecklist(taskId).expect(200);
    const second = await addChecklist(taskId).expect(200);

    expect(first.body.items).toHaveLength(3);
    expect(second.body.id).toBe(first.body.id);
  });

  it('gives a task titled like a §57a task no checklist without the flag (AUT-3204)', async () => {
    const { taskId } = await seedTask('§57a Begutachtung', false);

    const detail = await mechanicTask(taskId).expect(200);
    expect(detail.body).toMatchObject({
      isPickerlTask: false,
      hasPickerlChecklist: false,
    });
    await addChecklist(taskId).expect(400);
  });

  it('migrates both spellings and tasks with a checklist, and nothing else (AUT-3204)', async () => {
    const spaced = await seedTask('§57a Begutachtung', false);
    const hyphen = await seedTask('§57a-Begutachtung', false);
    const other = await seedTask('Ölservice', false);
    const renamed = await seedPickerlOrder();
    await runWithTenantContext(tenantId, () =>
      prisma.workshopTask.updateMany({
        where: { id: renamed.taskId, tenant_id: tenantId },
        data: { title: 'Jahresprüfung', is_pickerl: false },
      }),
    );

    const migration = await readFile(
      resolve(
        process.cwd(),
        'prisma/migrations/20270107120000_aut3204_task_is_pickerl/migration.sql',
      ),
      'utf8',
    );
    // The column already exists here; only the two backfill statements run again.
    for (const statement of migration.split(';')) {
      if (statement.includes('UPDATE "workshop_tasks"')) {
        await base.$executeRawUnsafe(statement);
      }
    }

    const flags = await runWithTenantContext(tenantId, () =>
      prisma.workshopTask.findMany({
        where: {
          tenant_id: tenantId,
          id: {
            in: [spaced, hyphen, other, renamed].map((task) => task.taskId),
          },
        },
        select: { id: true, is_pickerl: true },
      }),
    );
    const flagOf = new Map(flags.map((task) => [task.id, task.is_pickerl]));
    expect(
      [spaced, hyphen, renamed, other].map((task) => flagOf.get(task.taskId)),
    ).toEqual([true, true, true, false]);
  });

  it('keeps the checklist flag on the response of an order edit (AUT-3204)', async () => {
    const { orderId, taskId } = await seedTask('§57a-Begutachtung', true);

    const edited = await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${orderId}`)
      .set('Authorization', adminToken)
      .send({ priority: 'HIGH' })
      .expect(200);

    expect(edited.body.tasks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: taskId, has_pickerl_checklist: false }),
      ]),
    );
  });

  it('deletes a §57a task together with its checklist (AUT-3204)', async () => {
    const { orderId } = await seedPickerlOrder();
    const added = await request(app.getHttpServer())
      .post(`/api/workshop/orders/${orderId}/tasks`)
      .set('Authorization', adminToken)
      .send({ title: '§57a Begutachtung', isPickerl: true })
      .expect(201);

    await request(app.getHttpServer())
      .delete(`/api/workshop/orders/${orderId}/tasks/${added.body.id}`)
      .set('Authorization', adminToken)
      .expect(200);

    const left = await runWithTenantContext(tenantId, () =>
      prisma.workshopInspection.count({
        where: { tenant_id: tenantId, workshop_order_id: orderId },
      }),
    );
    expect(left).toBe(1);
  });
});
