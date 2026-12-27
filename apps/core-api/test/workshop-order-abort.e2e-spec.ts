import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  seedTestEmployee,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(120000);

const HOUR_MS = 3_600_000;

describe('Stop started work on a workshop order (AUT-3202 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let foreign: TestTenantResult;
  let tenantId: string;
  let siteId: string;
  let customerId: string;
  let authService: AuthService;
  let admin: string;
  let serial = 0;

  const http = () => request(app.getHttpServer());

  const abort = (orderId: string, body: object, token = admin) =>
    http()
      .post(`/api/workshop/orders/${orderId}/abort`)
      .set('Authorization', token)
      .set('x-tenant-id', tenantId)
      .set('x-site-id', siteId)
      .send(body);

  const billTime = {
    reason: 'Customer collects the car',
    charge: 'TIME',
    hourlyRate: 100,
    timeLineLabel: 'Arbeitszeit',
  };
  const billNothing = { reason: 'Customer withdrew', charge: 'NOTHING' };

  /** A started order: one task in work with a running time of `hours`, one planned labor and part request line. */
  async function startedOrder(hours = 1.5) {
    serial += 1;
    // One running time per employee, so every order gets its own mechanic.
    const mechanic = await seedTestEmployee(prisma, {
      tenantId,
      name: `Mechanic ${serial}`,
      role: 'MECHANIC',
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customerId,
        make: 'VW',
        model: 'Golf',
        year: 2020,
        plate: `W ${serial} AB`,
        vin: `AUT3202${String(serial).padStart(10, '0')}`,
      },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        order_number: `WO-3202-${serial}`,
        status: 'IN_PROGRESS',
        customer_id: customerId,
        vehicle_id: vehicle.id,
        mechanic_id: mechanic.id,
      },
    });
    const task = await prisma.workshopTask.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: order.id,
        title: 'Clutch',
        status: 'IN_PROGRESS',
      },
    });
    await prisma.workshopTaskLineItem.createMany({
      data: [
        {
          tenant_id: tenantId,
          workshop_task_id: task.id,
          type: 'LABOR',
          item_no: 'AW',
          description: 'Replace clutch',
          quantity: 4,
          unit_price: 90,
        },
        {
          tenant_id: tenantId,
          workshop_task_id: task.id,
          type: 'PART',
          part_execution_status: 'REQUESTED',
          item_no: '',
          description: 'Clutch kit',
          quantity: 1,
          unit_price: 0,
        },
      ],
    });
    if (hours > 0) {
      await prisma.laborEntry.create({
        data: {
          tenant_id: tenantId,
          workshop_task_id: task.id,
          employee_id: mechanic.id,
          started_at: new Date(Date.now() - hours * HOUR_MS),
        },
      });
    }
    return { orderId: order.id, taskId: task.id };
  }

  const stateOf = async (orderId: string) => ({
    order: await prisma.workshopOrder.findFirstOrThrow({
      where: { id: orderId, tenant_id: tenantId },
    }),
    task: await prisma.workshopTask.findFirstOrThrow({
      where: { workshop_order_id: orderId, tenant_id: tenantId },
      include: { line_items: true, labor_entries: true },
    }),
  });

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'aut3202');
    foreign = await createTestTenant(basePrisma, 'aut3202b');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    authService = app.get(AuthService);
    admin = `Bearer ${createTestAuthToken(authService, tenant, { role: 'ADMIN' })}`;
    customerId = (
      await prisma.customer.create({
        data: {
          tenant_id: tenantId,
          first_name: 'Erika',
          last_name: 'Beispiel',
        },
      })
    ).id;
  });

  afterAll(async () => {
    for (const id of [tenant?.tenantId, foreign?.tenantId]) {
      if (id) await cleanupTestTenantGraph(basePrisma, id);
    }
    await teardownTestApp(app, basePrisma);
  });

  it('WHEN nothing is billed THEN the order is cancelled, the time is closed and kept and requests are cancelled', async () => {
    const { orderId } = await startedOrder();

    const res = await abort(orderId, billNothing).expect(200);

    expect(res.body).toMatchObject({
      status: 'CANCELLED',
      abort_reason: 'Customer withdrew',
      abort_charge: 'NOTHING',
    });
    const { task } = await stateOf(orderId);
    expect(task.status).toBe('PAUSED');
    expect(task.labor_entries).toHaveLength(1);
    expect(task.labor_entries[0].ended_at).not.toBeNull();
    expect(
      task.line_items.find((line) => line.type === 'PART')
        ?.part_execution_status,
    ).toBe('CANCELLED');
  });

  it('WHEN time is billed THEN the order is completed with one line for the clocked hours and can be invoiced', async () => {
    const { orderId } = await startedOrder();

    await abort(orderId, billTime).expect(200);

    const { order, task } = await stateOf(orderId);
    expect(order.status).toBe('COMPLETED');
    expect(task.status).toBe('PAUSED');
    const labor = task.line_items.filter((line) => line.type === 'LABOR');
    expect(labor).toHaveLength(1);
    expect(labor[0].description).toBe('Arbeitszeit: Clutch');
    expect(Number(labor[0].quantity)).toBe(1.5);
    expect(Number(labor[0].unit_price)).toBe(100);
    const invoice = await http()
      .post(`/api/workshop/orders/${orderId}/create-invoice`)
      .set('Authorization', admin)
      .set('x-tenant-id', tenantId)
      .set('x-site-id', siteId)
      .send({})
      .expect(201);
    const items = await prisma.invoiceItem.findMany({
      where: { invoice_id: (invoice.body as { id: string }).id },
    });
    expect(items.map((item) => Number(item.quantity))).toEqual([1.5]);
  });

  it('WHEN started work is cancelled THEN the refusal names the way out', async () => {
    const { orderId } = await startedOrder();
    const res = await http()
      .post(`/api/workshop/orders/${orderId}/cancel`)
      .set('Authorization', admin)
      .set('x-tenant-id', tenantId)
      .set('x-site-id', siteId)
      .expect(409);
    expect(res.body.code).toBe('WORKSHOP_ORDER_WORK_STARTED');
  });

  it('WHEN an issued part, no clocked time or no reason THEN stopping is refused and nothing changes', async () => {
    const issued = await startedOrder();
    const item = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: 'CLUTCH-3202',
        name: 'Clutch kit',
        cost_price: 100,
        retail_price: 200,
      },
    });
    await prisma.workshopTaskLineItem.updateMany({
      where: {
        tenant_id: tenantId,
        workshop_task_id: issued.taskId,
        type: 'PART',
      },
      data: { part_execution_status: 'CONSUMED', catalog_item_id: item.id },
    });
    const withPart = await abort(issued.orderId, billNothing).expect(409);
    expect(withPart.body.code).toBe('WORKSHOP_ORDER_PARTS_ISSUED');

    const untimed = await startedOrder(0);
    const noTime = await abort(untimed.orderId, billTime).expect(409);
    expect(noTime.body.code).toBe('WORKSHOP_ABORT_NO_TIME');

    await abort(untimed.orderId, { charge: 'NOTHING', reason: '  ' }).expect(
      400,
    );

    for (const id of [issued.orderId, untimed.orderId]) {
      const { order } = await stateOf(id);
      expect(order).toMatchObject({ status: 'IN_PROGRESS', aborted_at: null });
    }
  });

  it('WHEN a role without order update or another tenant stops an order THEN it is refused', async () => {
    const { orderId } = await startedOrder();
    const accounting = await createMemberBearer(
      basePrisma,
      authService,
      tenant,
      'ACCOUNTING',
    );
    await abort(orderId, billNothing, accounting).expect(403);
    await http()
      .post(`/api/workshop/orders/${orderId}/abort`)
      .set(
        'Authorization',
        `Bearer ${createTestAuthToken(authService, foreign, { role: 'ADMIN' })}`,
      )
      .send(billNothing)
      .expect(404);
    expect((await stateOf(orderId)).order.status).toBe('IN_PROGRESS');
  });
});
