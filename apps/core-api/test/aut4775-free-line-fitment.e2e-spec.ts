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
  resolveTestMainSiteId,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import {
  createEstimateTestApp,
  enableEstimateSend,
  restoreEnv,
} from './support/estimate-test-app.js';
import { teardownTestApp } from './test-lifecycle.js';

type Line = {
  id: string;
  type: string;
  itemNo: string;
  description: string;
  unitPrice: number;
  qty: number;
  isFreeOfCharge?: boolean;
  fitmentNotes?: string;
  fitmentConfirmedAt?: string;
  lineDiscountPercent?: number;
};
type Order = {
  tasks: { id: string; lineItemsVersion: number; lineItems: Line[] }[];
};

describe('Free lines and fitment check (e2e, AUT-4775)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let adminToken: string;
  let techToken: string;
  let customerId: string;
  const createdUserIds: string[] = [];
  let restoreEstimateSend: () => void;
  let previousWriterFlag: string | undefined;

  const api = () => request(app.getHttpServer());
  const auth = (token = adminToken) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    previousWriterFlag = process.env.INVOICE_BRANDING_WRITER_ENABLED;
    restoreEstimateSend = enableEstimateSend();
    app = await createEstimateTestApp('e2e-aut4775');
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
        email: `aut4775-${Date.now()}@example.com`,
        type: 'PRIVATE',
        address_street: 'Hauptstraße 2',
        address_zip: '8010',
        address_city: 'Graz',
        address_country: 'AT',
      },
    });
    customerId = customer.id;

    const siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const uid = `aut4775-tech-${tenantId}`;
    const user = await prisma.user.create({
      data: {
        firebaseUid: uid,
        email: `tech-4775-${tenantId}@test.local`,
        active_tenant_id: tenantId,
        active_site_id: siteId,
      },
    });
    createdUserIds.push(user.id);
    await seedTestTenantMember(basePrisma, {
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
    techToken = app.get(AuthService).createTestToken({
      sub: uid,
      email: user.email,
      tenantId,
      role: 'TECH',
    });
  });

  afterAll(async () => {
    restoreEstimateSend();
    restoreEnv('INVOICE_BRANDING_WRITER_ENABLED', previousWriterFlag);
    await prisma.workshopEstimateBrandAssetReference.deleteMany();
    await prisma.notificationOutbox.deleteMany();
    await prisma.workshopEstimateApprovalToken.deleteMany();
    await prisma.workshopEstimateVersion.deleteMany();
    await prisma.workshopEstimate.deleteMany();
    await prisma.workshopEstimateSequence.deleteMany();
    await prisma.invoiceItem.deleteMany();
    await prisma.invoice.deleteMany();
    await prisma.workshopTaskLineItem.deleteMany();
    await prisma.workshopTask.deleteMany();
    await prisma.workshopOrder.deleteMany();
    await prisma.vehicle.deleteMany();
    await prisma.customer.deleteMany();
    await cleanupTestUsers(basePrisma, createdUserIds);
    await teardownTestApp(app, prisma);
  });

  const item = (
    type: 'LABOR' | 'PART' | 'FEE',
    itemNo: string,
    unitPrice: number,
  ) => ({ type, itemNo, description: itemNo, qty: 1, unitPrice });

  async function createOrder(items: ReturnType<typeof item>[]) {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2019,
        vin: `VIN-4775-${randomUUID()}`,
        customer_id: customerId,
      },
    });
    const order = await api()
      .post('/api/workshop/orders')
      .set(auth())
      .send({
        customerId,
        vehicleId: vehicle.id,
        odometer: 1000,
        fuelLevel: 50,
      })
      .expect(201);
    const orderId = order.body.id as string;
    const task = await api()
      .post(`/api/workshop/orders/${orderId}/tasks`)
      .set(auth())
      .send({ title: 'Bremsen' })
      .expect(201);
    const taskId = task.body.id as string;
    await saveLines(orderId, taskId, 0, items);
    return { orderId, taskId };
  }

  function saveLines(
    orderId: string,
    taskId: string,
    expectedLineItemsVersion: number,
    items: object[],
  ) {
    return api()
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
      .set(auth())
      .send({ expectedLineItemsVersion, items })
      .expect(200);
  }

  async function read(orderId: string) {
    const res = await api()
      .get(`/api/workshop/orders/${orderId}`)
      .set(auth())
      .expect(200);
    return (res.body as Order).tasks[0];
  }

  const lineByNo = async (orderId: string, itemNo: string) =>
    (await read(orderId)).lineItems.find((line) => line.itemNo === itemNo)!;

  const lineUrl = (orderId: string, taskId: string, lineId: string) =>
    `/api/workshop/orders/${orderId}/tasks/${taskId}/line-items/${lineId}`;

  const markFree = (
    ids: { orderId: string; taskId: string },
    lineId: string,
    freeOfCharge: boolean,
    token = adminToken,
  ) =>
    api()
      .post(`${lineUrl(ids.orderId, ids.taskId, lineId)}/free-of-charge`)
      .set(auth(token))
      .send({ freeOfCharge });

  const confirmFitment = (
    ids: { orderId: string; taskId: string },
    line: Line,
    token = adminToken,
  ) =>
    api()
      .post(`${lineUrl(ids.orderId, ids.taskId, line.id)}/fitment-check`)
      .set(auth(token))
      .send({ itemNo: line.itemNo });

  async function createEstimate(orderId: string) {
    const res = await api()
      .post(`/api/workshop/orders/${orderId}/estimates`)
      .set(auth())
      .expect(201);
    return res.body.versions[0].id as string;
  }

  async function blockers(orderId: string) {
    const res = await api()
      .get(`/api/workshop/orders/${orderId}/estimates`)
      .set(auth())
      .expect(200);
    return (
      res.body.data[0].customer_send_blockers as {
        code: string;
        item_no: string;
      }[]
    ).map((blocker) => `${blocker.code}:${blocker.item_no}`);
  }

  const send = (versionId: string) =>
    api()
      .post(`/api/workshop/estimates/${versionId}/send`)
      .set(auth())
      .send({ notifyCustomerByEmail: false });

  const historyFields = async (orderId: string) =>
    (
      await prisma.auditLog.findMany({
        where: {
          tenant_id: tenantId,
          entity_type: 'WorkshopOrder',
          entity_id: orderId,
          source: 'workshop-line-mark',
        },
        orderBy: { occurred_at: 'asc' },
      })
    ).map((row) => row.after);

  it('blocks sending on a price of 0 and sends once labor and part are marked free', async () => {
    const ids = await createOrder([
      item('LABOR', 'LAB-BRAKE', 0),
      item('PART', 'PART-CLIP', 0),
    ]);
    const versionId = await createEstimate(ids.orderId);
    expect(await blockers(ids.orderId)).toEqual([
      'ZERO_UNIT_PRICE:LAB-BRAKE',
      'ZERO_UNIT_PRICE:PART-CLIP',
    ]);
    await send(versionId).expect(422);

    const labor = await lineByNo(ids.orderId, 'LAB-BRAKE');
    const part = await lineByNo(ids.orderId, 'PART-CLIP');
    await markFree(ids, labor.id, true).expect(200);
    await markFree(ids, part.id, true).expect(200);

    expect(await blockers(ids.orderId)).toEqual([]);
    expect(await lineByNo(ids.orderId, 'LAB-BRAKE')).toMatchObject({
      isFreeOfCharge: true,
      unitPrice: 0,
      qty: 1,
    });
    await send(versionId).expect(200);
    const sent = await api()
      .get(`/api/workshop/estimates/${versionId}`)
      .set(auth())
      .expect(200);
    expect(JSON.stringify(sent.body)).toContain('"is_free_of_charge":true');
    expect(await historyFields(ids.orderId)).toEqual([
      { line_free_of_charge: true, line_item_id: labor.id },
      { line_free_of_charge: true, line_item_id: part.id },
    ]);
  });

  it('counts the price as missing again once the mark is removed, also on a fixed-price line', async () => {
    const ids = await createOrder([item('LABOR', 'LAB-FIX', 40)]);
    await createEstimate(ids.orderId);
    const line = await lineByNo(ids.orderId, 'LAB-FIX');
    await prisma.workshopTaskLineItem.update({
      where: { id: line.id },
      data: { is_fixed_price: true, standard_aw: 1 },
    });
    await markFree(ids, line.id, true).expect(200);
    await markFree(ids, line.id, false).expect(200);

    expect(await blockers(ids.orderId)).toEqual(['ZERO_UNIT_PRICE:LAB-FIX']);
    expect(
      (await lineByNo(ids.orderId, 'LAB-FIX')).isFreeOfCharge,
    ).toBeUndefined();
    expect(await historyFields(ids.orderId)).toEqual([
      { line_free_of_charge: true, line_item_id: line.id },
      { line_free_of_charge: false, line_item_id: line.id },
    ]);
  });

  it('removes the discount when a line becomes free, and a price above 0 removes the mark', async () => {
    const ids = await createOrder([item('LABOR', 'LAB-DISC', 50)]);
    let task = await read(ids.orderId);
    const line = task.lineItems[0];
    await saveLines(ids.orderId, ids.taskId, task.lineItemsVersion, [
      {
        ...item('LABOR', 'LAB-DISC', 50),
        id: line.id,
        lineDiscountPercent: 10,
      },
    ]);

    await markFree(ids, line.id, true).expect(200);
    task = await read(ids.orderId);
    expect(task.lineItems[0]).toMatchObject({
      isFreeOfCharge: true,
      unitPrice: 0,
      lineDiscountPercent: 0,
    });

    await saveLines(ids.orderId, ids.taskId, task.lineItemsVersion, [
      { ...item('LABOR', 'LAB-DISC', 30), id: line.id },
    ]);
    expect(
      (await read(ids.orderId)).lineItems[0].isFreeOfCharge,
    ).toBeUndefined();
  });

  it('refuses a fee line and a role that may not change line prices', async () => {
    const ids = await createOrder([
      item('LABOR', 'LAB-ROLE', 0),
      item('FEE', 'FEE-1', 5),
    ]);
    const fee = await lineByNo(ids.orderId, 'FEE-1');
    const labor = await lineByNo(ids.orderId, 'LAB-ROLE');

    const refused = await markFree(ids, fee.id, true).expect(409);
    expect(refused.body.code).toBe('WORKSHOP_LINE_FREE_UNSUPPORTED');
    await markFree(ids, labor.id, true, techToken).expect(403);
    await confirmFitment(ids, labor, techToken).expect(403);
    expect(
      (await lineByNo(ids.orderId, 'LAB-ROLE')).isFreeOfCharge,
    ).toBeUndefined();
  });

  it('sends once the fitment is confirmed, stores who and when, and asks again for another part', async () => {
    const ids = await createOrder([item('PART', 'PART-FIT', 20)]);
    const created = await lineByNo(ids.orderId, 'PART-FIT');
    // The catalog stores the note when the line is created.
    await prisma.workshopTaskLineItem.update({
      where: { id: created.id },
      data: { fitment_notes: 'ab Fahrgestellnummer 123' },
    });
    const versionId = await createEstimate(ids.orderId);
    expect(await blockers(ids.orderId)).toEqual(['CLAIMED_FITMENT:PART-FIT']);
    await send(versionId).expect(422);

    const stale = await confirmFitment(ids, {
      ...created,
      itemNo: 'OTHER',
    }).expect(409);
    expect(stale.body.code).toBe('WORKSHOP_LINE_PART_CHANGED');
    await confirmFitment(ids, created).expect(200);

    expect(await blockers(ids.orderId)).toEqual([]);
    const confirmed = await lineByNo(ids.orderId, 'PART-FIT');
    expect(confirmed.fitmentNotes).toBe('ab Fahrgestellnummer 123');
    expect(confirmed.fitmentConfirmedAt).toBeDefined();
    const stored = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { id: created.id },
    });
    expect(stored.fitment_confirmed_by_user_id).toEqual(expect.any(String));
    expect(await historyFields(ids.orderId)).toEqual([
      { line_fitment_confirmed: true, line_item_id: created.id },
    ]);

    await prisma.workshopTaskLineItem.update({
      where: { id: created.id },
      data: { item_no: 'PART-NEW' },
    });
    expect(await blockers(ids.orderId)).toEqual(['CLAIMED_FITMENT:PART-NEW']);
  });

  it('keeps the mark on a copied line and on a new estimate version', async () => {
    const ids = await createOrder([
      item('LABOR', 'LAB-KEEP', 0),
      item('LABOR', 'LAB-SENT', 80),
    ]);
    const line = await lineByNo(ids.orderId, 'LAB-KEEP');
    await markFree(ids, line.id, true).expect(200);
    await api()
      .post(`${lineUrl(ids.orderId, ids.taskId, line.id)}/copy`)
      .set(auth())
      .expect(200);
    expect(
      (await read(ids.orderId)).lineItems.filter((l) => l.isFreeOfCharge),
    ).toHaveLength(2);

    const versionId = await createEstimate(ids.orderId);
    await send(versionId).expect(200);
    const revision = await api()
      .post(`/api/workshop/orders/${ids.orderId}/estimates/revisions`)
      .set(auth())
      .expect(201);
    const latest = revision.body.id as string;
    const preview = await api()
      .get(`/api/workshop/estimates/${latest}`)
      .set(auth())
      .expect(200);
    expect(
      JSON.stringify(preview.body).split('"is_free_of_charge":true').length - 1,
    ).toBe(2);
  });

  it('bills a free line as free on the invoice', async () => {
    const ids = await createOrder([
      item('LABOR', 'LAB-GIFT', 0),
      item('LABOR', 'LAB-PAID', 80),
    ]);
    const line = await lineByNo(ids.orderId, 'LAB-GIFT');
    await markFree(ids, line.id, true).expect(200);
    await api()
      .patch(`/api/workshop/orders/${ids.orderId}/tasks/${ids.taskId}`)
      .set(auth())
      .send({ status: 'DONE' })
      .expect(200);
    const draft = await api()
      .post('/api/invoices/drafts')
      .set(auth())
      .send({ workshopOrderId: ids.orderId })
      .expect(201);
    const billed = await prisma.invoiceItem.findMany({
      where: { invoice_id: draft.body.id as string },
      orderBy: { position: 'asc' },
    });
    expect(billed.map((row) => row.is_free_of_charge)).toEqual([true, false]);
  });
});
