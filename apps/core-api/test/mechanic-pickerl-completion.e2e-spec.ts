import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createPickerlTaskAndInspection,
  PICKERL_TEMPLATE_CODE,
} from '../src/workshop/workshop-pickerl.helpers.js';
import {
  cleanupTestTenantGraph,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/** AUT-3190: a §57a task is completed only with every point answered and every defect noted, on both routes. */
describe('§57a task completion rule (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let fixture: Awaited<ReturnType<typeof createTestTenant>>;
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
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();

    prisma = app.get<PrismaService>(PrismaService);
    const auth = app.get<AuthService>(AuthService);
    fixture = await createTestTenant(prisma, 'mech-57a');
    tenantId = fixture.tenantId;
    siteId = await resolveTestMainSiteId(prisma, tenantId);
    adminToken = createTestAuthToken(auth, fixture);

    await runWithTenantContext(tenantId, async () => {
      const firebaseUid = `e2e-57a-${Date.now()}`;
      const user = await prisma.user.create({
        data: { firebaseUid, email: `${firebaseUid}@workshop.local` },
      });
      mechanicUserId = user.id;
      await seedTestTenantMember(prisma, {
        tenantId,
        userId: user.id,
        role: 'TECH',
      });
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
      techToken = auth.createTestToken({
        sub: firebaseUid,
        email: user.email,
        tenantId,
        role: 'TECH',
      });
      const mechanic = await prisma.employee.create({
        data: {
          tenant_id: tenantId,
          name: 'E2E Mechanic',
          role: 'MECHANIC',
          is_active: true,
          user_id: user.id,
        },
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
    if (tenantId) await cleanupTestTenantGraph(prisma, tenantId);
    if (mechanicUserId) {
      await prisma.user.deleteMany({ where: { id: mechanicUserId } });
    }
    await teardownTestApp(app, prisma);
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
      .set('Authorization', `Bearer ${techToken}`)
      .send({ items })
      .expect(200);

  const complete = (taskId: string) =>
    request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskId}/complete`)
      .set('Authorization', `Bearer ${techToken}`);

  const officeDone = (orderId: string, taskId: string) =>
    request(app.getHttpServer())
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
      .set('Authorization', `Bearer ${adminToken}`)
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
});
