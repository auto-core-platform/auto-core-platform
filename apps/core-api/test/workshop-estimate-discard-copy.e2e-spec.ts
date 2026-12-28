import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  cleanupTestUsers,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import {
  createEstimateTestApp,
  enableEstimateSend,
} from './support/estimate-test-app.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Discard and copy workshop estimates (AUT-3893, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let adminToken: string;
  let customerId: string;
  let restoreEstimateSend: () => void;
  const createdUserIds: string[] = [];

  const api = () => request(app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${adminToken}` });

  async function newVehicle() {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2019,
        vin: `VIN-KVD-${randomUUID()}`,
        customer_id: customerId,
      },
    });
    return vehicle.id;
  }

  async function newQuote(vehicleId?: string) {
    const res = await api()
      .post('/api/workshop/estimates')
      .set(auth())
      .send({ customerId, vehicleId: vehicleId ?? (await newVehicle()) })
      .expect(201);
    return res.body as {
      orderId: string;
      versionId: string;
      estimateNumber: string;
    };
  }

  const patchLines = (
    orderId: string,
    taskId: string,
    expectedLineItemsVersion: number,
    items: Record<string, unknown>[],
  ) =>
    api()
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
      .set(auth())
      .send({ expectedLineItemsVersion, items })
      .expect(200);

  const copyTo = async (versionId: string) => {
    const vehicleId = await newVehicle();
    const res = await api()
      .post(`/api/workshop/estimates/${versionId}/copy`)
      .set(auth())
      .send({ customerId, vehicleId })
      .expect(201);
    return { vehicleId, body: res.body as Record<string, string> };
  };

  const ordersOf = (vehicleId: string) =>
    prisma.workshopOrder.count({
      where: { tenant_id: tenantId, vehicle_id: vehicleId },
    });

  async function addLine(orderId: string, item: Record<string, unknown>) {
    const task = await api()
      .post(`/api/workshop/orders/${orderId}/tasks`)
      .set(auth())
      .send({ title: 'Service' })
      .expect(201);
    const taskId = task.body.id as string;
    await patchLines(orderId, taskId, 0, [item]);
    return taskId;
  }

  const labor = {
    type: 'LABOR',
    itemNo: 'LAB-SVC',
    description: 'Service',
    qty: 2,
    unitPrice: 80,
  };

  const discard = (versionId: string, cancelEmptyOrder?: boolean) =>
    api()
      .post(`/api/workshop/estimates/${versionId}/discard`)
      .set(auth())
      .send({ cancelEmptyOrder });

  const orderStatus = async (orderId: string) =>
    (
      await prisma.workshopOrder.findFirstOrThrow({
        where: { id: orderId, tenant_id: tenantId },
        select: { status: true },
      })
    ).status;

  beforeAll(async () => {
    restoreEstimateSend = enableEstimateSend();
    app = await createEstimateTestApp('e2e-estimate-discard-copy');
    basePrisma = app.get<PrismaService>(PrismaService);
    const testTenant = await createTestTenant(basePrisma);
    tenantId = testTenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    adminToken = createTestAuthToken(app.get(AuthService), testTenant);
    await seedReadySellerAndAccountingProfile(prisma, tenantId);
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Anna',
        last_name: 'Beispiel',
        email: `kvd-${Date.now()}@example.com`,
        type: 'PRIVATE',
        address_street: 'Hauptstraße 2',
        address_zip: '8010',
        address_city: 'Graz',
        address_country: 'AT',
      },
    });
    customerId = customer.id;
  });

  afterAll(async () => {
    restoreEstimateSend();
    await prisma.domainEventConsumerDelivery.deleteMany();
    await cleanupTestTenantGraph(basePrisma, tenantId);
    await cleanupTestUsers(basePrisma, createdUserIds);
    await teardownTestApp(app, basePrisma);
  });

  it('discards an empty draft, cancels its empty order on request and never reuses the number', async () => {
    const quote = await newQuote();

    const preview = await api()
      .get(`/api/workshop/estimates/${quote.versionId}/discard`)
      .set(auth())
      .expect(200);
    expect(preview.body.orderCancellable).toBe(true);

    const res = await discard(quote.versionId, true).expect(200);

    expect(res.body).toEqual({ orderId: quote.orderId, orderCancelled: true });
    expect(await orderStatus(quote.orderId)).toBe('CANCELLED');
    await api()
      .get(`/api/workshop/estimates/${quote.versionId}`)
      .set(auth())
      .expect(404);
    const next = await newQuote();
    expect(Number(next.estimateNumber.slice(-4))).toBeGreaterThan(
      Number(quote.estimateNumber.slice(-4)),
    );
  });

  it('keeps the order when it is not confirmed or holds work', async () => {
    const unconfirmed = await newQuote();
    await discard(unconfirmed.versionId).expect(200);
    expect(await orderStatus(unconfirmed.orderId)).toBe('INTAKE');

    const busy = await newQuote();
    await addLine(busy.orderId, labor);
    const preview = await api()
      .get(`/api/workshop/estimates/${busy.versionId}/discard`)
      .set(auth())
      .expect(200);
    expect(preview.body.orderCancellable).toBe(false);
    const res = await discard(busy.versionId, true).expect(200);
    expect(res.body.orderCancelled).toBe(false);
    expect(await orderStatus(busy.orderId)).toBe('INTAKE');
  });

  it('refuses a sent version, and discarding a revision leaves the sent one unchanged', async () => {
    const quote = await newQuote();
    await addLine(quote.orderId, labor);
    const sent = await api()
      .post(`/api/workshop/estimates/${quote.versionId}/send`)
      .set(auth())
      .expect(200);

    const refused = await discard(quote.versionId).expect(409);
    expect(refused.body.code).toBe('ESTIMATE_NOT_DISCARDABLE');

    const revision = await api()
      .post(`/api/workshop/orders/${quote.orderId}/estimates/revisions`)
      .set(auth())
      .expect(201);
    await discard(revision.body.id as string, true).expect(200);

    const after = await api()
      .get(`/api/workshop/estimates/${quote.versionId}`)
      .set(auth())
      .expect(200);
    expect(after.body).toMatchObject({
      status: 'SENT',
      snapshot_sha256: sent.body.snapshot_sha256,
    });
    expect(await orderStatus(quote.orderId)).toBe('INTAKE');
    const stored = await prisma.workshopEstimateVersion.findMany({
      where: { tenant_id: tenantId, id: quote.versionId },
      select: { is_latest: true },
    });
    expect(stored).toEqual([{ is_latest: true }]);
  });

  it('copies positions and quantities at current prices, without order notes', async () => {
    const operation = await prisma.laborOperation.create({
      data: {
        tenant_id: tenantId,
        code: `OP-${randomUUID()}`,
        description: 'Service',
        standard_aw: 2,
        hourly_rate: 80,
      },
    });
    const source = await newQuote();
    await addLine(source.orderId, { ...labor, laborOperationId: operation.id });
    await prisma.workshopOrder.updateMany({
      where: { id: source.orderId, tenant_id: tenantId },
      data: { notes: 'Kunde ruft zurück', reported_issue: 'Klappert' },
    });
    await prisma.laborOperation.updateMany({
      where: { id: operation.id, tenant_id: tenantId },
      data: { hourly_rate: 95 },
    });

    const res = await api()
      .post(`/api/workshop/estimates/${source.versionId}/copy`)
      .set(auth())
      .send({ customerId, vehicleId: await newVehicle() })
      .expect(201);

    expect(res.body.priceChanges).toEqual([
      {
        description: 'Service',
        previousUnitPrice: '80.00',
        unitPrice: '95.00',
      },
    ]);
    const order = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: res.body.orderId as string, tenant_id: tenantId },
      select: {
        notes: true,
        reported_issue: true,
        tasks: {
          select: {
            title: true,
            line_items: { select: { quantity: true, unit_price: true } },
          },
        },
      },
    });
    expect(order.notes).toBeNull();
    expect(order.reported_issue).toBeNull();
    expect(order.tasks).toHaveLength(1);
    expect(Number(order.tasks[0].line_items[0].quantity)).toBe(2);
    expect(Number(order.tasks[0].line_items[0].unit_price)).toBe(95);
  });

  it('keeps an order with a tyre measurement', async () => {
    const quote = await newQuote();
    const wheel = {
      treadInnerMm: 6,
      treadMiddleMm: 6,
      treadOuterMm: 6,
      season: 'SUMMER',
    };
    await api()
      .post(`/api/workshop-orders/${quote.orderId}/tyre-measurements`)
      .set(auth())
      .send({
        weightClass: 'UP_TO_3500_KG',
        wheels: ['FL', 'FR', 'RL', 'RR'].map((position) => ({
          ...wheel,
          position,
        })),
      })
      .expect(201);

    const preview = await api()
      .get(`/api/workshop/estimates/${quote.versionId}/discard`)
      .set(auth())
      .expect(200);

    expect(preview.body.orderCancellable).toBe(false);
  });

  it('copies a sent and approved version as a new draft without the approval', async () => {
    const source = await newQuote();
    await addLine(source.orderId, labor);
    const sent = await api()
      .post(`/api/workshop/estimates/${source.versionId}/send`)
      .set(auth())
      .expect(200);
    await api()
      .post(`/api/workshop/estimates/${source.versionId}/approve-advisor`)
      .set(auth())
      .send({
        decision: 'APPROVED',
        channel: 'PHONE',
        amount_quoted_gross: sent.body.total_gross as string,
        note: 'Telefonisch bestätigt',
      })
      .expect(201);
    const readSource = async () =>
      (
        await api()
          .get(`/api/workshop/estimates/${source.versionId}`)
          .set(auth())
          .expect(200)
      ).body as Record<string, unknown>;
    const before = await readSource();

    const { body } = await copyTo(source.versionId);

    const copy = await api()
      .get(`/api/workshop/estimates/${body.versionId}`)
      .set(auth())
      .expect(200);
    expect(copy.body).toMatchObject({ status: 'DRAFT', sent_at: null });
    expect(copy.body.approval ?? null).toBeNull();
    expect(await readSource()).toEqual(before);
    expect(before).toMatchObject({ status: 'APPROVED' });
  });

  it('copies an open part request without a number into one order', async () => {
    const source = await newQuote();
    const taskId = await addLine(source.orderId, labor);
    await prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: taskId,
        type: 'PART',
        part_execution_status: 'REQUESTED',
        item_no: '',
        description: 'Dichtung',
        quantity: 1,
        unit_price: 0,
      },
    });

    const { vehicleId, body } = await copyTo(source.versionId);

    expect(await ordersOf(vehicleId)).toBe(1);
    const lines = await prisma.workshopTaskLineItem.findMany({
      where: {
        tenant_id: tenantId,
        workshop_task: { workshop_order_id: body.orderId },
      },
      select: { item_no: true },
    });
    expect(lines.map((line) => line.item_no).sort()).toEqual(['-', 'LAB-SVC']);
  });

  it('copies a sent estimate whose deduction was removed afterwards', async () => {
    const group = await prisma.revenueGroup.create({
      data: {
        tenant_id: tenantId,
        name: 'Deductions',
        tax_rate: 20,
        account_number: '4800',
      },
    });
    const source = await newQuote();
    const taskId = await addLine(source.orderId, labor);
    const stored = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { tenant_id: tenantId, workshop_task_id: taskId },
      select: { id: true },
    });
    const kept = { ...labor, id: stored.id };
    await patchLines(source.orderId, taskId, 1, [
      kept,
      {
        type: 'FEE',
        itemNo: 'B-DED',
        description: 'Bonus card',
        qty: 1,
        unitPrice: -20,
        grossUnitPrice: -20,
        deductionReason: 'Bonus card redeemed',
        revenueGroupId: group.id,
      },
    ]);
    await api()
      .post(`/api/workshop/estimates/${source.versionId}/send`)
      .set(auth())
      .expect(200);
    await patchLines(source.orderId, taskId, 2, [kept]);

    const { vehicleId, body } = await copyTo(source.versionId);

    expect(await ordersOf(vehicleId)).toBe(1);
    expect(
      await prisma.workshopTaskLineItem.count({
        where: {
          tenant_id: tenantId,
          workshop_task: { workshop_order_id: body.orderId },
        },
      }),
    ).toBe(1);
  });

  it('copies a package estimate without its negative rounding line', async () => {
    const source = await newQuote();
    const taskId = await addLine(source.orderId, labor);
    await prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: taskId,
        type: 'FEE',
        item_no: 'PACKAGE',
        description: 'Rundung',
        quantity: 1,
        unit_price: -0.01,
      },
    });

    const { body } = await copyTo(source.versionId);

    const lines = await prisma.workshopTaskLineItem.findMany({
      where: {
        tenant_id: tenantId,
        workshop_task: { workshop_order_id: body.orderId },
      },
      select: { item_no: true },
    });
    expect(lines).toEqual([{ item_no: 'LAB-SVC' }]);
  });

  it('leaves no task and no reservation on an open order when a later task is refused', async () => {
    const siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const stamp = randomUUID().slice(0, 8);
    const bin = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        code: `KVD-BIN-${stamp}`,
        name: 'Copy bin',
        type: 'bin',
      },
    });
    const part = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `KVD-SKU-${stamp}`,
        name: 'Brake pad',
        cost_price: 10,
        retail_price: 100,
      },
    });
    await prisma.inventoryStock.create({
      data: {
        tenant_id: tenantId,
        catalog_item_id: part.id,
        site_id: siteId,
        location_id: bin.id,
        quantity_on_hand: 5,
        quantity_reserved: 0,
      },
    });
    const source = await newQuote();
    await addLine(source.orderId, {
      type: 'PART',
      itemNo: part.sku,
      description: 'Brake pad',
      qty: 1,
      unitPrice: 100,
      catalogItemId: part.id,
    });
    const refusedTaskId = await addLine(source.orderId, labor);
    // A quantity of 0 is refused when the line is written again.
    await prisma.workshopTaskLineItem.updateMany({
      where: { tenant_id: tenantId, workshop_task_id: refusedTaskId },
      data: { quantity: 0 },
    });
    // Discarding without cancelling leaves an open order without tasks on the vehicle.
    const vehicleId = await newVehicle();
    const open = await newQuote(vehicleId);
    await discard(open.versionId).expect(200);
    const openOrderId = open.orderId;
    const activeReservations = () =>
      prisma.partsReservation.count({
        where: { tenant_id: tenantId, status: { not: 'CANCELLED' } },
      });
    const reservedBefore = await activeReservations();

    await api()
      .post(`/api/workshop/estimates/${source.versionId}/copy`)
      .set(auth())
      .send({ customerId, vehicleId })
      .expect(400);

    expect(await activeReservations()).toBe(reservedBefore);
    expect(
      await prisma.workshopTask.count({
        where: { tenant_id: tenantId, workshop_order_id: openOrderId },
      }),
    ).toBe(0);
    expect(
      await prisma.workshopEstimate.count({
        where: { tenant_id: tenantId, workshop_order_id: openOrderId },
      }),
    ).toBe(0);
    expect(await orderStatus(openOrderId)).toBe('INTAKE');
  });

  it('refuses a copy without positions or onto a vehicle that already has an estimate', async () => {
    const empty = await newQuote();
    const untouched = await newVehicle();
    const noLines = await api()
      .post(`/api/workshop/estimates/${empty.versionId}/copy`)
      .set(auth())
      .send({ customerId, vehicleId: untouched })
      .expect(409);
    expect(noLines.body.code).toBe('ESTIMATE_COPY_NO_LINES');
    expect(await ordersOf(untouched)).toBe(0);

    await addLine(empty.orderId, labor);
    const taken = await newVehicle();
    await newQuote(taken);
    const inUse = await api()
      .post(`/api/workshop/estimates/${empty.versionId}/copy`)
      .set(auth())
      .send({ customerId, vehicleId: taken })
      .expect(409);
    expect(inUse.body.code).toBe('ESTIMATE_COPY_TARGET_IN_USE');
  });

  it('refuses TECH and hides another tenant', async () => {
    const quote = await newQuote();
    const firebaseUid = `kvd-tech-${randomUUID()}`;
    const email = `${firebaseUid}@example.com`;
    const tech = await basePrisma.user.create({
      data: { firebaseUid, email },
    });
    createdUserIds.push(tech.id);
    await seedTestTenantMember(basePrisma, {
      tenantId,
      userId: tech.id,
      role: 'TECH',
    });
    const otherTenant = await createTestTenant(basePrisma);
    const sessions = [
      {
        token: app.get(AuthService).createTestToken({
          sub: firebaseUid,
          email,
          tenantId,
          role: 'TECH',
        }),
        status: 403,
      },
      {
        token: createTestAuthToken(app.get(AuthService), otherTenant),
        status: 404,
      },
    ];

    for (const { token, status } of sessions) {
      const header = { Authorization: `Bearer ${token}` };
      const path = `/api/workshop/estimates/${quote.versionId}`;
      await api().get(`${path}/discard`).set(header).expect(status);
      await api().post(`${path}/discard`).set(header).expect(status);
      await api()
        .post(`${path}/copy`)
        .set(header)
        .send({ customerId, vehicleId: randomUUID() })
        .expect(status);
    }
    await api()
      .get(`/api/workshop/estimates/${quote.versionId}`)
      .set(auth())
      .expect(200);
  });
});
