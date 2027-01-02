import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { noticeTaskTitle } from '../src/vehicle/vehicle-notice-task-title.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createSiteMemberBearer,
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

  /** Replaces the running clock: its time would depend on when the test runs. 08:00:28 to 09:00:00 counts as one hour (AUT-4961). */
  const clockOneHour = (taskId: string) => {
    const fullHour = (Math.floor(Date.now() / HOUR_MS) - 2) * HOUR_MS;
    return prisma.laborEntry.updateMany({
      where: { tenant_id: tenantId, workshop_task_id: taskId },
      data: {
        started_at: new Date(fullHour + 28_000),
        ended_at: new Date(fullHour + HOUR_MS),
      },
    });
  };

  const staffPost = (url: string, body: object = {}) =>
    http()
      .post(url)
      .set('Authorization', admin)
      .set('x-tenant-id', tenantId)
      .set('x-site-id', siteId)
      .send(body);

  const location = async (code: string, type: 'bin' | 'staging_tote') =>
    (
      await prisma.storageLocation.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          code,
          name: code,
          type,
        },
      })
    ).id;

  const catalogItem = (sku: string) =>
    prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku,
        name: 'Clutch kit',
        cost_price: 100,
        retail_price: 200,
      },
    });

  /** Turns the order's part request into a catalog part line that waits for picking. */
  async function catalogPartLine(taskId: string, sku: string) {
    const item = await catalogItem(sku);
    const line = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { tenant_id: tenantId, workshop_task_id: taskId, type: 'PART' },
    });
    await prisma.workshopTaskLineItem.updateMany({
      where: { id: line.id, tenant_id: tenantId },
      data: {
        part_execution_status: 'PENDING_PICK',
        catalog_item_id: item.id,
        item_no: item.sku,
        unit_price: 200,
      },
    });
    return { lineId: line.id, itemId: item.id };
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
    const { orderId, taskId } = await startedOrder();
    await clockOneHour(taskId);

    await abort(orderId, billTime).expect(200);

    const { order, task } = await stateOf(orderId);
    expect(order.status).toBe('COMPLETED');
    expect(task.status).toBe('PAUSED');
    const labor = task.line_items.filter((line) => line.type === 'LABOR');
    expect(labor).toHaveLength(1);
    expect(labor[0].description).toBe('Arbeitszeit: Clutch');
    expect(Number(labor[0].quantity)).toBe(1);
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
    expect(items.map((item) => Number(item.quantity))).toEqual([1]);
  });

  /** A loaner fine that already sits on the order as its own line (AUT-3993). */
  async function addLoanerChargeLine(orderId: string, taskId: string) {
    const car = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Skoda',
        model: 'Fabia',
        year: 2022,
      },
    });
    const loaner = await prisma.loanerVehicle.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        vehicle_id: car.id,
        display_name: 'Pool Fabia',
      },
    });
    const booking = await prisma.loanerBooking.create({
      data: {
        tenant_id: tenantId,
        loaner_vehicle_id: loaner.id,
        customer_id: customerId,
        workshop_order_id: orderId,
        planned_from: new Date(Date.now() - 2 * HOUR_MS),
        planned_to: new Date(Date.now() - HOUR_MS),
        status: 'RETURNED',
      },
    });
    const line = await prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: taskId,
        type: 'FEE',
        part_execution_status: null,
        item_no: 'LEIH',
        description: 'Maut',
        quantity: 1,
        unit_price: 10,
        tax_rate: 20,
      },
    });
    await prisma.loanerCharge.create({
      data: {
        tenant_id: tenantId,
        booking_id: booking.id,
        kind: 'TOLL',
        description: 'Maut',
        amount_cents: 1200,
        tax_type: 'STANDARD',
        tax_rate: 20,
        fee_line_item_id: line.id,
      },
    });
    return line.id;
  }

  it('WHEN time is billed THEN a loaner charge line survives and is invoiced', async () => {
    const { orderId, taskId } = await startedOrder();
    const lineId = await addLoanerChargeLine(orderId, taskId);

    await abort(orderId, billTime).expect(200);

    const { task } = await stateOf(orderId);
    expect(task.line_items.map((line) => line.id)).toContain(lineId);
    const invoice = await staffPost(
      `/api/workshop/orders/${orderId}/create-invoice`,
    ).expect(201);
    const items = await prisma.invoiceItem.findMany({
      where: { invoice_id: (invoice.body as { id: string }).id },
    });
    expect(items.map((item) => item.description)).toContain('Maut');
  });

  it('WHEN time is billed THEN a priced part without a catalog article is cancelled and not invoiced', async () => {
    const { orderId, taskId } = await startedOrder();
    await clockOneHour(taskId);
    await prisma.workshopTaskLineItem.updateMany({
      where: { tenant_id: tenantId, workshop_task_id: taskId, type: 'PART' },
      data: { part_execution_status: null, unit_price: 300 },
    });

    await abort(orderId, billTime).expect(200);

    const invoice = await staffPost(
      `/api/workshop/orders/${orderId}/create-invoice`,
    ).expect(201);
    const items = await prisma.invoiceItem.findMany({
      where: { invoice_id: (invoice.body as { id: string }).id },
    });
    expect(items.map((item) => Number(item.quantity))).toEqual([1]);
    const { task } = await stateOf(orderId);
    expect(
      task.line_items.find((line) => line.type === 'PART')
        ?.part_execution_status,
    ).toBe('CANCELLED');
  });

  it('WHEN a part is staged THEN stopping books it back into the chosen bin', async () => {
    const { orderId, taskId } = await startedOrder();
    const binId = await location('ABORT-BIN', 'bin');
    const toteId = await location('ABORT-TOTE', 'staging_tote');
    const { lineId, itemId } = await catalogPartLine(taskId, 'STAGED-3202');
    await prisma.inventoryStock.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        catalog_item_id: itemId,
        location_id: binId,
        quantity_on_hand: 5,
      },
    });
    await staffPost(`/api/workshop/orders/${orderId}/pick-parts`, {
      destinationLocationId: toteId,
      items: [{ workshopTaskLineItemId: lineId, quantity: 1 }],
    }).expect(201);

    await abort(orderId, { ...billNothing, returnLocationId: binId }).expect(
      200,
    );

    const stockIn = async (locationId: string) =>
      Number(
        (
          await prisma.inventoryStock.findFirst({
            where: {
              tenant_id: tenantId,
              catalog_item_id: itemId,
              location_id: locationId,
            },
          })
        )?.quantity_on_hand ?? 0,
      );
    expect(await stockIn(binId)).toBe(5);
    expect(await stockIn(toteId)).toBe(0);
    const reservation = await prisma.partsReservation.findFirstOrThrow({
      where: { tenant_id: tenantId, workshop_task_line_item_id: lineId },
    });
    expect(reservation.status).toBe('CANCELLED');
    expect(Number(reservation.quantity_staged)).toBe(0);
    const line = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { id: lineId, tenant_id: tenantId },
    });
    expect(line.part_execution_status).toBe('CANCELLED');
  });

  it('WHEN time is billed with a staged part THEN its box waits for return, also once invoiced', async () => {
    const { orderId, taskId } = await startedOrder();
    const binId = await location('BOX-BIN', 'bin');
    const toteId = await location('BOX-TOTE', 'staging_tote');
    const { lineId, itemId } = await catalogPartLine(taskId, 'BOX-3202');
    await prisma.inventoryStock.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        catalog_item_id: itemId,
        location_id: binId,
        quantity_on_hand: 5,
      },
    });
    await staffPost(`/api/workshop/orders/${orderId}/pick-parts`, {
      destinationLocationId: toteId,
      items: [{ workshopTaskLineItemId: lineId, quantity: 1 }],
    }).expect(201);
    await abort(orderId, { ...billTime, returnLocationId: binId }).expect(200);
    await staffPost(`/api/workshop/orders/${orderId}/create-invoice`).expect(
      201,
    );

    const listed = async () => {
      const res = await http()
        .get('/api/workshop/pick-list?pageSize=100')
        .set('Authorization', admin)
        .set('x-tenant-id', tenantId)
        .set('x-site-id', siteId)
        .expect(200);
      return (
        res.body as { data: Array<{ id: string; pick_stage: string | null }> }
      ).data.find((row) => row.id === orderId);
    };
    expect((await listed())?.pick_stage).toBe('RETURN');
    // The full box is taken: another order cannot be picked into it.
    const other = await startedOrder();
    const next = await catalogPartLine(other.taskId, 'BOX-3202-B');
    await prisma.inventoryStock.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        catalog_item_id: next.itemId,
        location_id: binId,
        quantity_on_hand: 5,
      },
    });
    const pickNext = () =>
      staffPost(`/api/workshop/orders/${other.orderId}/pick-parts`, {
        destinationLocationId: toteId,
        items: [{ workshopTaskLineItemId: next.lineId, quantity: 1 }],
      });
    const refused = await pickNext().expect(409);
    expect(refused.body.code).toBe('STAGING_TOTE_OCCUPIED');

    await staffPost(`/api/workshop/orders/${orderId}/pick-box-returned`).expect(
      200,
    );

    expect(await listed()).toBeUndefined();
    expect((await stateOf(orderId)).order.staging_location_id).toBeNull();
    await pickNext().expect(201);
  });

  it('WHEN the box of a stopped order waits THEN a note leaves it stopped and new work is refused', async () => {
    const { orderId, taskId } = await startedOrder();
    const binId = await location('WAIT-BIN', 'bin');
    const toteId = await location('WAIT-TOTE', 'staging_tote');
    const { lineId, itemId } = await catalogPartLine(taskId, 'WAIT-3202');
    await prisma.inventoryStock.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        catalog_item_id: itemId,
        location_id: binId,
        quantity_on_hand: 5,
      },
    });
    await staffPost(`/api/workshop/orders/${orderId}/pick-parts`, {
      destinationLocationId: toteId,
      items: [{ workshopTaskLineItemId: lineId, quantity: 1 }],
    }).expect(201);
    await abort(orderId, { ...billTime, returnLocationId: binId }).expect(200);
    const addTask = () =>
      staffPost(`/api/workshop/orders/${orderId}/tasks`, { title: 'Brakes' });
    const stopped = {
      status: 'COMPLETED',
      abort_charge: 'TIME',
      staging_location_id: toteId,
    };

    await http()
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
      .set('Authorization', admin)
      .set('x-tenant-id', tenantId)
      .set('x-site-id', siteId)
      .send({ mechanicNotes: 'Customer collects at noon' })
      .expect(200);
    expect((await stateOf(orderId)).order).toMatchObject(stopped);

    const refused = await addTask().expect(409);
    expect(refused.body.code).toBe('WORKSHOP_ORDER_BOX_WAITING');
    expect((await stateOf(orderId)).order).toMatchObject(stopped);

    await staffPost(`/api/workshop/orders/${orderId}/pick-box-returned`).expect(
      200,
    );
    await addTask().expect(201);
    expect((await stateOf(orderId)).order).toMatchObject({
      status: 'IN_PROGRESS',
      aborted_at: null,
    });
  });

  it('WHEN a line is partly issued THEN stopping is refused', async () => {
    const { orderId, taskId } = await startedOrder();
    const { lineId } = await catalogPartLine(taskId, 'PARTLY-3202');
    await prisma.partsReservation.create({
      data: {
        tenant_id: tenantId,
        workshop_task_line_item_id: lineId,
        quantity: 2,
        quantity_consumed: 1,
        kind: 'ON_HAND',
        status: 'OPEN',
      },
    });

    const res = await abort(orderId, billNothing).expect(409);

    expect(res.body.code).toBe('WORKSHOP_ORDER_PARTS_ISSUED');
    expect((await stateOf(orderId)).order.status).toBe('IN_PROGRESS');
  });

  it('WHEN work was stopped THEN the mechanic cannot report the task as done', async () => {
    const { orderId, taskId } = await startedOrder();
    const { order } = await stateOf(orderId);
    const user = await createSiteMemberBearer(
      basePrisma,
      authService,
      tenant,
      'TECH',
      siteId,
    );
    const login = await basePrisma.user.findUniqueOrThrow({
      where: { firebaseUid: `e2e-tech-${tenantId}` },
      select: { id: true },
    });
    await prisma.employee.updateMany({
      where: { id: order.mechanic_id!, tenant_id: tenantId },
      data: { user_id: login.id },
    });
    await abort(orderId, billNothing).expect(200);

    await http()
      .post(`/api/mechanic/tasks/${taskId}/complete`)
      .set('Authorization', user)
      .set('x-tenant-id', tenantId)
      .set('x-site-id', siteId)
      .expect(409);

    expect((await stateOf(orderId)).task.status).toBe('PAUSED');
  });

  it('WHEN a stopped order gets new work and is finished THEN it is no longer marked as stopped', async () => {
    const { orderId, taskId } = await startedOrder();
    await abort(orderId, billTime).expect(200);

    await staffPost(`/api/workshop/orders/${orderId}/tasks`, {
      title: 'Brakes',
    }).expect(201);

    expect((await stateOf(orderId)).order).toMatchObject({
      status: 'IN_PROGRESS',
      aborted_at: null,
      abort_reason: null,
      abort_charge: null,
    });
    const tasks = await prisma.workshopTask.findMany({
      where: { tenant_id: tenantId, workshop_order_id: orderId },
    });
    expect(tasks.map((task) => task.id)).toContain(taskId);
    for (const task of tasks) {
      await http()
        .patch(`/api/workshop/orders/${orderId}/tasks/${task.id}`)
        .set('Authorization', admin)
        .set('x-tenant-id', tenantId)
        .set('x-site-id', siteId)
        .send({
          status: 'DONE',
          estimateOverrideReason: 'Agreed with the customer',
          endOpenLabor: true,
        })
        .expect(200);
    }
    expect((await stateOf(orderId)).order).toMatchObject({
      status: 'COMPLETED',
      aborted_at: null,
    });
    const audit = await prisma.auditLog.findFirst({
      where: {
        tenant_id: tenantId,
        entity_type: 'WorkshopOrder',
        entity_id: orderId,
        before: { path: ['abort_reason'], equals: billTime.reason },
      },
    });
    expect(audit).not.toBeNull();
  });

  it('WHEN one campaign task is done THEN stopping closes its notice and reopens the other', async () => {
    const { orderId } = await startedOrder();
    const { order } = await stateOf(orderId);
    const notices = [];
    for (const title of ['Recall A', 'Recall B']) {
      notices.push(
        await prisma.vehicleNotice.create({
          data: {
            tenant_id: tenantId,
            vehicle_id: order.vehicle_id,
            type: 'CAMPAIGN',
            title,
            resolved_workshop_order_id: orderId,
          },
        }),
      );
      await prisma.workshopTask.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: orderId,
          title: noticeTaskTitle(notices.at(-1)!),
          status: title === 'Recall A' ? 'DONE' : 'NOT_STARTED',
        },
      });
    }

    await abort(orderId, billNothing).expect(200);

    const after = await prisma.vehicleNotice.findMany({
      where: { tenant_id: tenantId, id: { in: notices.map((n) => n.id) } },
      orderBy: { title: 'asc' },
    });
    expect(after.map((n) => [n.status, n.resolved_workshop_order_id])).toEqual([
      ['DONE', orderId],
      ['OPEN', null],
    ]);
  });

  it('WHEN started work is cancelled THEN the refusal names the way out', async () => {
    const { orderId } = await startedOrder();
    const res = await http()
      .post(`/api/workshop/orders/${orderId}/cancel`)
      .send({ reason: 'DUPLICATE' })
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
