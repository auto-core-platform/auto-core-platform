import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { resolvePickWindow } from '../src/workshop/workshop-pick-window.js';
import { createRoleBearer } from './helpers/role-session.js';
import {
  createWorkshopInvoicingSuite,
  createWorkshopVehicle,
} from './helpers/workshop-invoicing-suite.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';

const HOUR = 3_600_000;

describe('Pick list: planned orders and boxes to put back (AUT-4079) (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let authToken: string;
  let customerId: string;
  let tenantId: string;
  let siteId: string;
  let binId: string;
  let window: Awaited<ReturnType<typeof resolvePickWindow>>;
  let sequence = 0;

  beforeAll(async () => {
    ({ app, basePrisma, prisma, tenantId, authToken, customerId } =
      await createWorkshopInvoicingSuite());
    siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    binId = (
      await prisma.storageLocation.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          code: 'PLAN-BIN',
          name: 'Planned bin',
          type: 'bin',
        },
      })
    ).id;
    // Same clock and calendar as the API, so the fixtures never drift across midnight or a weekend.
    window = await resolvePickWindow(prisma, tenantId, siteId);
  });

  // No tenant cleanup: picked stock leaves immutable ledger rows that point at the reservations.
  afterAll(async () => {
    await teardownTestApp(app, basePrisma);
  });

  const tomorrow = () => new Date(window.tomorrowStart.getTime() + 12 * HOUR);
  const afterWindow = () => new Date(window.end.getTime() + 36 * HOUR);
  const api = () => request(app.getHttpServer());
  const bearer = () => `Bearer ${authToken}`;

  async function createPlannedOrder(start: Date, quantity = 1) {
    const stamp = `${Date.now()}-${(sequence += 1)}`;
    const vehicleId = await createWorkshopVehicle(prisma, customerId);
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        order_number: `PLAN-${stamp}`,
        status: 'SCHEDULED',
        customer_id: customerId,
        vehicle_id: vehicleId,
        scheduled_start_at: start,
      },
    });
    const task = await prisma.workshopTask.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: order.id,
        title: 'Brakes',
      },
    });
    const catalogItem = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `PLAN-SKU-${stamp}`,
        name: 'Brake pad',
        cost_price: 10,
        retail_price: 20,
      },
    });
    const line = await prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: task.id,
        type: 'PART',
        part_execution_status: 'PENDING_PICK',
        item_no: catalogItem.sku,
        description: catalogItem.name,
        quantity,
        unit_price: 20,
        catalog_item_id: catalogItem.id,
      },
    });
    await prisma.inventoryStock.create({
      data: {
        tenant_id: tenantId,
        catalog_item_id: catalogItem.id,
        site_id: siteId,
        location_id: binId,
        quantity_on_hand: 5,
      },
    });
    const tote = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        code: `PLAN-TOTE-${stamp}`,
        name: 'Planned tote',
        type: 'staging_tote',
      },
    });
    return {
      orderId: order.id,
      taskId: task.id,
      lineId: line.id,
      toteId: tote.id,
    };
  }

  type Fixture = Awaited<ReturnType<typeof createPlannedOrder>>;

  const pick = (fixture: Fixture, toteId = fixture.toteId) =>
    api()
      .post(`/api/workshop/orders/${fixture.orderId}/pick-parts`)
      .set('Authorization', bearer())
      .send({
        destinationLocationId: toteId,
        items: [{ workshopTaskLineItemId: fixture.lineId, quantity: 1 }],
      });

  const returnStaged = (fixture: Fixture) =>
    api()
      .post(
        `/api/workshop/orders/${fixture.orderId}/tasks/${fixture.taskId}/line-items/${fixture.lineId}/return-staged`,
      )
      .set('Authorization', bearer())
      .send({ returnLocationId: binId, stillNeeded: true })
      .expect(200);

  async function listRow(
    orderId: string,
    when?: string,
    query: Record<string, string> = {},
  ) {
    const res = await api()
      .get('/api/workshop/pick-list')
      .query({ pageSize: 100, ...(when ? { when } : {}), ...query })
      .set('Authorization', bearer())
      .expect(200);
    return res.body.data.find((row: { id: string }) => row.id === orderId) as
      | {
          pick_stage: string | null;
          pick_approval: string | null;
          status: string;
        }
      | undefined;
  }

  const toteOf = async (orderId: string) =>
    (
      await prisma.workshopOrder.findFirstOrThrow({
        where: { id: orderId, tenant_id: tenantId },
        select: { staging_location_id: true },
      })
    ).staging_location_id;

  it('lists tomorrow as planned and filters by today and tomorrow', async () => {
    const fixture = await createPlannedOrder(tomorrow());

    expect(await listRow(fixture.orderId)).toMatchObject({
      pick_stage: 'PLANNED',
    });
    expect(await listRow(fixture.orderId, 'tomorrow')).toBeDefined();
    expect(await listRow(fixture.orderId, 'today')).toBeUndefined();
    await api()
      .get('/api/workshop/pick-list')
      .query({ when: 'next-week' })
      .set('Authorization', bearer())
      .expect(400);
  });

  it('WHEN the queue is read THEN a row is under 1 kB without contact data, prices or costs (AUT-4116)', async () => {
    const fixture = await createPlannedOrder(tomorrow(), 2);

    const row = await listRow(fixture.orderId);

    expect(Object.keys(row ?? {}).sort()).toEqual([
      'box_to_return',
      'customer_name',
      'id',
      'mechanic_name',
      'order_number',
      'pick_approval',
      'pick_stage',
      'priority',
      'progress',
      'scheduled_start_at',
      'staging',
      'staging_location_id',
      'status',
      'vehicle',
    ]);
    const json = JSON.stringify(row);
    expect(json).not.toMatch(/email|phone|address|price|cost|tasks/i);
    expect(Buffer.byteLength(json)).toBeLessThanOrEqual(1024);
  });

  it('counts a partly filled box as partial, not open (AUT-4093)', async () => {
    const fixture = await createPlannedOrder(tomorrow(), 2);
    const inState = (pickState: string) =>
      listRow(fixture.orderId, undefined, { pickState });

    expect(await inState('open')).toBeDefined();
    expect(await inState('partial')).toBeUndefined();

    await pick(fixture).expect(201);

    expect(await inState('partial')).toBeDefined();
    expect(await inState('open')).toBeUndefined();
  });

  it('WHEN an order is urgent THEN it leads the queue and the priority filter finds it (AUT-4087)', async () => {
    const sooner = await createPlannedOrder(tomorrow());
    const later = await createPlannedOrder(
      new Date(tomorrow().getTime() + HOUR),
    );
    await prisma.workshopOrder.updateMany({
      where: { id: later.orderId, tenant_id: tenantId },
      data: { priority: 'URGENT' },
    });
    const ids = async (query: Record<string, string>) => {
      const res = await api()
        .get('/api/workshop/pick-list')
        .query({ pageSize: 100, ...query })
        .set('Authorization', bearer())
        .expect(200);
      return res.body.data.map((row: { id: string }) => row.id) as string[];
    };

    const all = await ids({});
    expect(all[0]).toBe(later.orderId);
    expect(all).toContain(sooner.orderId);
    expect(await ids({ priority: 'URGENT' })).toEqual([later.orderId]);
    const normal = await ids({ priority: 'NORMAL' });
    expect(normal).toContain(sooner.orderId);
    expect(normal).not.toContain(later.orderId);
    await api()
      .get('/api/workshop/pick-list')
      .query({ priority: 'SOON' })
      .set('Authorization', bearer())
      .expect(400);
  });

  it('keeps orders beyond the next working day out and refuses to pick them', async () => {
    const fixture = await createPlannedOrder(afterWindow());

    expect(await listRow(fixture.orderId)).toBeUndefined();
    const res = await pick(fixture).expect(422);
    expect(res.body.code).toBe('WORKSHOP_PICK_ORDER_NOT_ELIGIBLE');
  });

  it('stages a planned order into a box that stays with it, then reports a moved appointment', async () => {
    const fixture = await createPlannedOrder(tomorrow());
    await pick(fixture).expect(201);
    expect(await toteOf(fixture.orderId)).toBe(fixture.toteId);
    const other = await createPlannedOrder(tomorrow());
    const occupied = await pick(other, fixture.toteId).expect(409);
    expect(occupied.body.code).toBe('STAGING_TOTE_OCCUPIED');
    expect(await listRow(fixture.orderId)).toBeUndefined();

    await prisma.workshopOrder.updateMany({
      where: { id: fixture.orderId, tenant_id: tenantId },
      data: { scheduled_start_at: afterWindow() },
    });
    expect(await listRow(fixture.orderId)).toMatchObject({
      pick_stage: 'RETURN',
    });

    await returnStaged(fixture);
    expect(await listRow(fixture.orderId)).toBeUndefined();

    // The job still needs the part; only the box is free again.
    const line = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { id: fixture.lineId, tenant_id: tenantId },
    });
    expect(line.quantity.toNumber()).toBe(1);
    expect(line.part_execution_status).toBe('PENDING_PICK');
    const open = await prisma.partsReservation.findMany({
      where: {
        tenant_id: tenantId,
        workshop_task_line_item_id: fixture.lineId,
        status: 'OPEN',
      },
    });
    expect(open).toHaveLength(1);
    expect(open[0].location_id).toBe(binId);
    expect(await toteOf(fixture.orderId)).toBeNull();
    await pick(other, fixture.toteId).expect(201);

    await prisma.workshopOrder.updateMany({
      where: { id: fixture.orderId, tenant_id: tenantId },
      data: { scheduled_start_at: tomorrow() },
    });
    expect(await listRow(fixture.orderId)).toMatchObject({
      pick_stage: 'PLANNED',
    });
    const freeTote = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        code: `PLAN-TOTE-AGAIN-${Date.now()}`,
        name: 'Second planned tote',
        type: 'staging_tote',
      },
    });
    await pick(fixture, freeTote.id).expect(201);
  });

  const stagedBoxes = async (token = bearer()) =>
    (
      await api()
        .get('/api/workshop/pick-staged')
        .set('Authorization', token)
        .expect(200)
    ).body.data as { orderId: string }[];

  const stagedBox = async (orderId: string) =>
    (await stagedBoxes()).find((box) => box.orderId === orderId);

  it('lists a staged box until its parts are taken out, only for its tenant (AUT-4092)', async () => {
    const fixture = await createPlannedOrder(tomorrow());
    expect(await stagedBox(fixture.orderId)).toBeUndefined();

    await pick(fixture).expect(201);
    expect(await stagedBox(fixture.orderId)).toMatchObject({
      toteCode: expect.stringMatching(/^PLAN-TOTE-/),
      toteName: 'Planned tote',
      stagedAt: expect.any(String),
      overdue: false,
    });

    const tech = await createRoleBearer(
      app,
      basePrisma,
      { tenantId } as Parameters<typeof createRoleBearer>[2],
      siteId,
      'TECH',
    );
    await api()
      .get('/api/workshop/pick-staged')
      .set('Authorization', `Bearer ${tech}`)
      .expect(403);

    const foreign = await createTestTenant(basePrisma);
    const foreignToken = createTestAuthToken(app.get(AuthService), foreign);
    expect(await stagedBoxes(`Bearer ${foreignToken}`)).toEqual([]);
    await cleanupTestTenantGraph(
      createTenantAwarePrisma(basePrisma, foreign.tenantId),
      foreign.tenantId,
    ).catch(() => undefined);

    // Entnahme: the mechanic takes all parts out of the box.
    await api()
      .post(
        `/api/workshop/orders/${fixture.orderId}/tasks/${fixture.taskId}/line-items/${fixture.lineId}/issue`,
      )
      .set('Authorization', bearer())
      .send({})
      .expect(200);
    expect(await stagedBox(fixture.orderId)).toBeUndefined();
  });

  const cancel = (fixture: Fixture) =>
    api()
      .post(`/api/workshop/orders/${fixture.orderId}/cancel`)
      .set('Authorization', bearer())
      .send({ reason: 'DUPLICATE' })
      .expect(200);

  /** Reserves the line, cancels the order and leaves it ready to be reopened (AUT-4028). */
  async function cancelReservedOrder() {
    const fixture = await createPlannedOrder(tomorrow());
    await api()
      .post('/api/parts-reservations')
      .set('Authorization', bearer())
      .send({
        workshopTaskLineItemId: fixture.lineId,
        quantity: 1,
        locationId: binId,
      })
      .expect(201);
    await cancel(fixture);
    expect(await partState(fixture)).toEqual({
      quantity: 0,
      status: 'CANCELLED',
      reservations: [],
      reserved: 0,
    });
    return fixture;
  }

  /** The part line, its active reservations and the reserved stock of its catalog item. */
  async function partState(fixture: Fixture) {
    const line = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { id: fixture.lineId, tenant_id: tenantId },
    });
    const reservations = await prisma.partsReservation.findMany({
      where: {
        tenant_id: tenantId,
        workshop_task_line_item_id: fixture.lineId,
        status: 'OPEN',
      },
    });
    const stock = await prisma.inventoryStock.findFirstOrThrow({
      where: {
        tenant_id: tenantId,
        catalog_item_id: line.catalog_item_id!,
        location_id: binId,
      },
    });
    return {
      quantity: line.quantity.toNumber(),
      status: line.part_execution_status,
      reservations: reservations.map((row) => row.quantity.toNumber()),
      reserved: stock.quantity_reserved.toNumber(),
    };
  }

  const reopen = (fixture: Fixture) =>
    api()
      .post(`/api/workshop/orders/${fixture.orderId}/reopen-cancelled`)
      .set('Authorization', bearer())
      .expect(200);

  it('reserves the parts again when a cancellation is taken back (AUT-4028)', async () => {
    const fixture = await cancelReservedOrder();

    const res = await reopen(fixture);

    expect(res.body.conflicts.parts).toEqual([]);
    expect(await partState(fixture)).toEqual({
      quantity: 1,
      status: 'PENDING_PICK',
      reservations: [1],
      reserved: 1,
    });
  });

  it('brings the order back and names a part whose stock was taken meanwhile (AUT-4028)', async () => {
    const fixture = await cancelReservedOrder();
    const line = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { id: fixture.lineId, tenant_id: tenantId },
    });
    await prisma.inventoryStock.updateMany({
      where: {
        tenant_id: tenantId,
        catalog_item_id: line.catalog_item_id!,
        location_id: binId,
      },
      data: { quantity_on_hand: 0 },
    });

    const res = await reopen(fixture);

    expect(res.body.order.status).toBe('SCHEDULED');
    expect(res.body.conflicts.parts).toEqual([
      { description: 'Brake pad', quantity: 1 },
    ]);
    expect(await partState(fixture)).toEqual({
      quantity: 1,
      status: 'PENDING_PICK',
      reservations: [],
      reserved: 0,
    });
  });

  it('reports the box of a cancelled order until the desk confirms it', async () => {
    const fixture = await createPlannedOrder(tomorrow());
    await pick(fixture).expect(201);

    await cancel(fixture);

    expect(await listRow(fixture.orderId)).toMatchObject({
      pick_stage: 'RETURN',
      status: 'CANCELLED',
    });
    expect(await toteOf(fixture.orderId)).toBe(fixture.toteId);

    const confirm = () =>
      api()
        .post(`/api/workshop/orders/${fixture.orderId}/pick-box-returned`)
        .set('Authorization', bearer())
        .expect(200);
    await confirm();
    await confirm();
    expect(await toteOf(fixture.orderId)).toBeNull();
    expect(await listRow(fixture.orderId)).toBeUndefined();
  });

  it('refuses the box confirmation for a live order, a mechanic and another tenant', async () => {
    const fixture = await createPlannedOrder(tomorrow());
    const url = `/api/workshop/orders/${fixture.orderId}/pick-box-returned`;

    const live = await api()
      .post(url)
      .set('Authorization', bearer())
      .expect(422);
    expect(live.body.code).toBe('WORKSHOP_PICK_ORDER_NOT_ELIGIBLE');

    const tech = await createRoleBearer(
      app,
      basePrisma,
      { tenantId } as Parameters<typeof createRoleBearer>[2],
      siteId,
      'TECH',
    );
    await api().post(url).set('Authorization', `Bearer ${tech}`).expect(403);

    const foreign = await createTestTenant(basePrisma);
    const foreignToken = createTestAuthToken(app.get(AuthService), foreign);
    await api()
      .post(url)
      .set('Authorization', `Bearer ${foreignToken}`)
      .expect(404);
    await cleanupTestTenantGraph(
      createTenantAwarePrisma(basePrisma, foreign.tenantId),
      foreign.tenantId,
    ).catch(() => undefined);
  });

  /** A real draft estimate; the send and the decision have their own specs, so only the status is set here. */
  async function draftEstimate(orderId: string) {
    const created = await api()
      .post(`/api/workshop/orders/${orderId}/estimates`)
      .set('Authorization', bearer())
      .expect(201);
    const versionId = created.body.versions[0].id as string;
    return (status: 'SENT' | 'APPROVED' | 'DECLINED') =>
      prisma.workshopEstimateVersion.updateMany({
        where: { id: versionId, tenant_id: tenantId },
        data: { status },
      });
  }

  it('marks a waiting estimate, leaves it out of the day filters and clears it on approval (AUT-3875)', async () => {
    const fixture = await createPlannedOrder(tomorrow());
    const setStatus = await draftEstimate(fixture.orderId);

    expect(await listRow(fixture.orderId)).toMatchObject({
      pick_approval: 'WAITING',
    });
    expect(await listRow(fixture.orderId, 'tomorrow')).toBeUndefined();
    expect(
      await listRow(fixture.orderId, 'tomorrow', { approval: 'waiting' }),
    ).toBeDefined();

    await setStatus('APPROVED');

    expect(await listRow(fixture.orderId, 'tomorrow')).toMatchObject({
      pick_approval: null,
    });
    expect(
      await listRow(fixture.orderId, undefined, { approval: 'waiting' }),
    ).toBeUndefined();
  });

  it('removes a declined order from the list and refuses to pick it (AUT-3875)', async () => {
    const fixture = await createPlannedOrder(tomorrow());
    await (
      await draftEstimate(fixture.orderId)
    )('DECLINED');

    expect(await listRow(fixture.orderId)).toBeUndefined();
    const res = await pick(fixture).expect(422);
    expect(res.body.code).toBe('WORKSHOP_PICK_ESTIMATE_DECLINED');
    const detail = await api()
      .get(`/api/workshop/orders/${fixture.orderId}`)
      .set('Authorization', bearer())
      .expect(200);
    expect(detail.body.pick_approval).toBe('DECLINED');
  });

  it('asks for parts picked before the decline to go back (AUT-3875)', async () => {
    const fixture = await createPlannedOrder(tomorrow());
    const setStatus = await draftEstimate(fixture.orderId);
    await pick(fixture).expect(201);
    await setStatus('DECLINED');

    expect(await listRow(fixture.orderId)).toMatchObject({
      pick_stage: 'RETURN',
      pick_approval: 'DECLINED',
    });
    await returnStaged(fixture);
    expect(await listRow(fixture.orderId)).toBeUndefined();
  });

  it('asks for received purchase order parts to go back after the decline (AUT-3875)', async () => {
    const fixture = await createPlannedOrder(tomorrow());
    const setStatus = await draftEstimate(fixture.orderId);
    // The state goods receipt leaves: an ordered part staged into the order's tote, the line staged.
    await prisma.partsReservation.create({
      data: {
        tenant_id: tenantId,
        workshop_task_line_item_id: fixture.lineId,
        kind: 'REQUISITION',
        status: 'STAGED',
        quantity: 1,
        quantity_received: 1,
        quantity_staged: 1,
        location_id: fixture.toteId,
      },
    });
    await prisma.workshopTaskLineItem.updateMany({
      where: { id: fixture.lineId, tenant_id: tenantId },
      data: { part_execution_status: 'STAGED' },
    });
    await prisma.workshopOrder.updateMany({
      where: { id: fixture.orderId, tenant_id: tenantId },
      data: { staging_location_id: fixture.toteId },
    });
    await setStatus('DECLINED');

    expect(await listRow(fixture.orderId)).toMatchObject({
      pick_stage: 'RETURN',
      pick_approval: 'DECLINED',
    });
  });

  // Last: its 100 orders would push other fixtures off the first queue page.
  it('WHEN shortages of 100 orders are asked THEN one answer arrives within 400 ms (AUT-4116)', async () => {
    const orderIds: string[] = [];
    for (let index = 0; index < 100; index += 1) {
      orderIds.push((await createPlannedOrder(tomorrow(), 9)).orderId);
    }
    const ask = () =>
      api()
        .get('/api/workshop/pick-shortages')
        .query({ orderIds: orderIds.join(',') })
        .set('Authorization', bearer())
        .expect(200);
    await ask();

    const started = performance.now();
    const res = await ask();

    expect(performance.now() - started).toBeLessThan(400);
    expect(res.body.shortageOrderIds).toEqual(orderIds);
  }, 120_000);
});
