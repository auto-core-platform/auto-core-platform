import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestUsers,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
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

  async function addLine(orderId: string, item: Record<string, unknown>) {
    const task = await api()
      .post(`/api/workshop/orders/${orderId}/tasks`)
      .set(auth())
      .send({ title: 'Service' })
      .expect(201);
    await api()
      .patch(
        `/api/workshop/orders/${orderId}/tasks/${task.body.id as string}/line-items`,
      )
      .set(auth())
      .send({ expectedLineItemsVersion: 0, items: [item] })
      .expect(200);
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
    await prisma.workshopEstimateBrandAssetReference.deleteMany();
    await prisma.notificationOutbox.deleteMany();
    await prisma.workshopEstimateApprovalToken.deleteMany();
    await prisma.workshopEstimateVersion.deleteMany();
    await prisma.workshopEstimate.deleteMany();
    await prisma.workshopEstimateSequence.deleteMany();
    await prisma.workshopTaskLineItem.deleteMany();
    await prisma.workshopTask.deleteMany();
    await prisma.workshopOrder.deleteMany();
    await prisma.vehicle.deleteMany();
    await prisma.laborOperation.deleteMany();
    await prisma.customer.deleteMany();
    await cleanupTestUsers(basePrisma, createdUserIds);
    await teardownTestApp(app, prisma);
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
      { description: 'Service', previousUnitPrice: '80.00', unitPrice: '95.00' },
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

  it('refuses a copy without positions or onto a vehicle that already has an estimate', async () => {
    const empty = await newQuote();
    const noLines = await api()
      .post(`/api/workshop/estimates/${empty.versionId}/copy`)
      .set(auth())
      .send({ customerId, vehicleId: await newVehicle() })
      .expect(409);
    expect(noLines.body.code).toBe('ESTIMATE_COPY_NO_LINES');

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
