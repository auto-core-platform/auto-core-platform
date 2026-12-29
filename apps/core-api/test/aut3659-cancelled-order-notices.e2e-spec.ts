import { INestApplication } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { bootstrapE2eApp, createE2eTenant } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const MIGRATION = resolve(
  process.cwd(),
  'prisma/migrations/20261222120000_aut3659_release_notices_of_cancelled_orders/migration.sql',
);

describe('AUT-3659 cancelled orders release their planned notices (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createE2eTenant>>;
  let siteId: string;
  let seq = 0;

  beforeAll(async () => {
    ({ app, basePrisma } = await bootstrapE2eApp());
    tenant = await createE2eTenant(app, basePrisma, 'aut3659');
    siteId = await resolveTestMainSiteId(basePrisma, tenant.tenantId);
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  const auth = () => `Bearer ${tenant.authToken}`;
  const http = () => request(app.getHttpServer());

  async function newVehicle() {
    seq += 1;
    return tenant.prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        make: 'Synthetic',
        model: 'Car',
        year: 2020,
        vin: `AUT3659${String(seq).padStart(10, '0')}`,
      },
    });
  }

  async function newOrder(
    vehicleId: string,
    status: 'SCHEDULED' | 'CANCELLED' = 'SCHEDULED',
  ) {
    seq += 1;
    return tenant.prisma.workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        vehicle_id: vehicleId,
        order_number: `AUT3659-WO-${Date.now()}-${seq}`,
        odometer: 1,
        fuel_level: 50,
        status,
      },
    });
  }

  async function newRecall(
    vehicleId: string,
    extra: { status?: 'DONE'; resolved_workshop_order_id?: string } = {},
  ) {
    seq += 1;
    return tenant.prisma.vehicleNotice.create({
      data: {
        tenant_id: tenant.tenantId,
        vehicle_id: vehicleId,
        type: 'RECALL',
        title: 'Synthetic brake recall',
        external_ref: `SYN-RC-${seq}`,
        ...extra,
      },
    });
  }

  const addToOrder = (orderId: string, noticeId: string) =>
    http()
      .post(`/api/workshop/orders/${orderId}/notice-tasks`)
      .set('Authorization', auth())
      .send({ notice_id: noticeId });

  const cancel = (orderId: string) =>
    http()
      .post(`/api/workshop/orders/${orderId}/cancel`)
      .send({ reason: 'DUPLICATE' })
      .set('Authorization', auth());

  async function caseList(ref: string, state: 'OPEN' | 'PLANNED') {
    const res = await http()
      .get('/api/vehicle-notices/open')
      .query({ external_ref: ref, state })
      .set('Authorization', auth())
      .expect(200);
    return res.body as {
      total: number;
      actions: { open: number; planned: number }[];
    };
  }

  const reload = (id: string) =>
    tenant.prisma.vehicleNotice.findFirstOrThrow({
      where: { id, tenant_id: tenant.tenantId },
    });

  async function expectOpenAgain(ref: string) {
    const open = await caseList(ref, 'OPEN');
    expect(open.total).toBe(1);
    expect(open.actions).toEqual([
      expect.objectContaining({ open: 1, planned: 0 }),
    ]);
    expect((await caseList(ref, 'PLANNED')).total).toBe(0);
  }

  it('cancel puts the recall back to open with matching counters, and it can be planned on a new order', async () => {
    const vehicle = await newVehicle();
    const first = await newOrder(vehicle.id);
    const recall = await newRecall(vehicle.id);
    await addToOrder(first.id, recall.id).expect(201);
    expect((await caseList(recall.external_ref!, 'PLANNED')).total).toBe(1);

    await cancel(first.id).expect(200);

    await expectOpenAgain(recall.external_ref!);
    const audit = await tenant.prisma.auditLog.findMany({
      where: {
        tenant_id: tenant.tenantId,
        entity_type: 'VehicleNotice',
        entity_id: recall.id,
      },
    });
    expect(audit.map((row) => row.after)).toContainEqual(
      expect.objectContaining({ resolved_workshop_order_id: null }),
    );
    const second = await newOrder(vehicle.id);
    await addToOrder(second.id, recall.id).expect(201);
    expect((await reload(recall.id)).resolved_workshop_order_id).toBe(
      second.id,
    );
  });

  it('cancel leaves a resolved case unchanged', async () => {
    const vehicle = await newVehicle();
    const order = await newOrder(vehicle.id);
    const done = await newRecall(vehicle.id, {
      status: 'DONE',
      resolved_workshop_order_id: order.id,
    });

    await cancel(order.id).expect(200);

    expect(await reload(done.id)).toEqual(done);
  });

  it('a refused cancel keeps the case planned', async () => {
    const vehicle = await newVehicle();
    const order = await newOrder(vehicle.id);
    const recall = await newRecall(vehicle.id);
    await addToOrder(order.id, recall.id).expect(201);
    await tenant.prisma.workshopTask.updateMany({
      where: { tenant_id: tenant.tenantId, workshop_order_id: order.id },
      data: { status: 'IN_PROGRESS' },
    });

    const res = await cancel(order.id).expect(409);

    expect(res.body.code).toBe('WORKSHOP_ORDER_WORK_STARTED');
    expect((await reload(recall.id)).resolved_workshop_order_id).toBe(order.id);
  });

  it('deleting the task from the order puts the recall back to open and it can be planned again', async () => {
    const vehicle = await newVehicle();
    const order = await newOrder(vehicle.id);
    const recall = await newRecall(vehicle.id);
    await addToOrder(order.id, recall.id).expect(201);
    const taskRow = await tenant.prisma.workshopTask.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, workshop_order_id: order.id },
    });

    await http()
      .delete(`/api/workshop/orders/${order.id}/tasks/${taskRow.id}`)
      .set('Authorization', auth())
      .expect(200);

    await expectOpenAgain(recall.external_ref!);
    await addToOrder(order.id, recall.id).expect(201);
  });

  it('the cleanup migration releases only open cases of cancelled orders and audits them', async () => {
    const vehicle = await newVehicle();
    const cancelled = await newOrder(vehicle.id, 'CANCELLED');
    const active = await newOrder(vehicle.id);
    const stuck = await newRecall(vehicle.id, {
      resolved_workshop_order_id: cancelled.id,
    });
    const done = await newRecall(vehicle.id, {
      status: 'DONE',
      resolved_workshop_order_id: cancelled.id,
    });
    const planned = await newRecall(vehicle.id, {
      resolved_workshop_order_id: active.id,
    });

    await basePrisma.$executeRawUnsafe(readFileSync(MIGRATION, 'utf8'));

    await expectOpenAgain(stuck.external_ref!);
    expect(await reload(done.id)).toEqual(done);
    expect(await reload(planned.id)).toEqual(planned);
    const audit = await tenant.prisma.auditLog.findMany({
      where: {
        tenant_id: tenant.tenantId,
        entity_id: { in: [stuck.id, done.id, planned.id] },
      },
    });
    expect(audit).toEqual([
      expect.objectContaining({
        entity_id: stuck.id,
        actor_type: 'SYSTEM',
        before: expect.objectContaining({
          resolved_workshop_order_id: cancelled.id,
        }),
        after: expect.objectContaining({ resolved_workshop_order_id: null }),
      }),
    ]);
  });
});
