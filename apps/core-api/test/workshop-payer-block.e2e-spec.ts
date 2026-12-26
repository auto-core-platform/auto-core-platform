import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Blocked payer of a workshop order (e2e, AUT-4624)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let admin: string;
  let owner: string;
  const override = {
    overrideCustomerBlock: true,
    blockOverrideReason: 'Kulanz',
  };

  const api = () => request(app.getHttpServer());
  const as = (auth: string, req: request.Test) =>
    req.set('Authorization', auth);

  const createPayer = (block: 'NONE' | 'ALL' = 'ALL') =>
    prisma.customer.create({
      data: {
        tenant_id: tenantId,
        type: 'COMPANY',
        company_name: 'Synthetic Leasing GmbH',
        first_name: 'Synthetic',
        last_name: 'Leasing',
        email: `billing-${randomUUID()}@leasing.example`,
        address_street: 'Leasingweg 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
        block_level: block,
        block_reason: block === 'ALL' ? 'Offene Rechnungen' : null,
      },
    });

  const setBlock = (id: string, block_level: 'NONE' | 'ALL') =>
    prisma.customer.update({
      where: { id },
      data: { block_level, block_reason: 'Offene Rechnungen' },
    });

  async function createParty(customerBlock: 'NONE' | 'ALL' = 'NONE') {
    const customer = await seedInvoiceReadyCustomer(basePrisma, tenantId);
    // The shared seed has one fixed address; a second customer needs its own.
    await prisma.customer.update({
      where: { id: customer.id },
      data: { email: `kunde-${randomUUID()}@example.com` },
    });
    if (customerBlock === 'ALL') await setBlock(customer.id, 'ALL');
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        vin: `WVW${randomUUID().replace(/-/g, '').slice(0, 14).toUpperCase()}`,
        make: 'VW',
        model: 'Golf',
        year: 2022,
        customer_id: customer.id,
      },
    });
    return { customerId: customer.id, vehicleId: vehicle.id };
  }

  const createOrder = (auth: string, body: Record<string, unknown>) =>
    as(auth, api().post('/api/workshop/orders')).send(body);

  const intake = (
    party: { customerId: string; vehicleId: string },
    extra: Record<string, unknown> = {},
  ) => ({ ...party, odometer: 1000, fuelLevel: 50, ...extra });

  /** An appointment from tomorrow on, booked while nobody is blocked. */
  async function bookAppointment(billToCustomerId: string) {
    const party = await createParty();
    const start = new Date(Date.now() + 24 * 3_600_000);
    const res = await createOrder(admin, {
      ...party,
      billToCustomerId,
      status: 'SCHEDULED',
      scheduledStartAt: start.toISOString(),
      scheduledEndAt: new Date(start.getTime() + 3_600_000).toISOString(),
    }).expect(201);
    return { party, orderId: res.body.id as string };
  }

  /** An order the owner allowed despite the blocked payer. */
  async function exceptedOrder() {
    const party = await createParty();
    const payer = await createPayer();
    const res = await createOrder(
      owner,
      intake(party, { billToCustomerId: payer.id, ...override }),
    ).expect(201);
    return { party, payer, orderId: res.body.id as string };
  }

  const exceptions = (orderId: string) =>
    prisma.auditLog.findMany({
      where: {
        tenant_id: tenantId,
        entity_id: orderId,
        source: 'customer_block_override',
      },
    });

  const orderCount = (vehicleId: string) =>
    prisma.workshopOrder.count({
      where: { tenant_id: tenantId, vehicle_id: vehicleId },
    });

  async function invoiceDraft(orderId: string) {
    const task = await as(
      admin,
      api().post(`/api/workshop/orders/${orderId}/tasks`),
    )
      .send({ title: 'Replace brake pads' })
      .expect(201);
    const taskUrl = `/api/workshop/orders/${orderId}/tasks/${task.body.id}`;
    await as(admin, api().patch(`${taskUrl}/line-items`))
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'LABOR',
            itemNo: 'LAB-001',
            description: 'Brake labor',
            qty: 1,
            unitPrice: 80,
          },
        ],
      })
      .expect(200);
    await as(admin, api().patch(taskUrl)).send({ status: 'DONE' }).expect(200);
    const draft = await as(admin, api().post('/api/invoices/drafts'))
      .send({ workshopOrderId: orderId })
      .expect(201);
    return draft.body.id as string;
  }

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const auth = app.get(AuthService);
    const tenant = await createTestTenant(basePrisma, 'aut-4624');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    admin = `Bearer ${createTestAuthToken(auth, tenant)}`;
    owner = await createMemberBearer(basePrisma, auth, tenant, 'OWNER');
    const site = await prisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    const user = await basePrisma.user.update({
      where: { firebaseUid: `e2e-owner-${tenantId}` },
      data: { active_site_id: site.id },
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenantId,
        user_id: user.id,
        site_id: site.id,
        is_active: true,
      },
    });
    await seedReadySellerAndAccountingProfile(basePrisma, tenantId);
  });

  afterAll(async () => {
    if (basePrisma && tenantId) {
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    if (app) await teardownTestApp(app);
  });

  it('WHEN the payer is blocked and the customer is free THEN the order is refused and names the payer', async () => {
    const party = await createParty();
    const payer = await createPayer();
    const res = await createOrder(
      owner,
      intake(party, { billToCustomerId: payer.id }),
    ).expect(400);
    expect(res.body).toMatchObject({
      code: 'CUSTOMER_PAYER_BLOCKED_ORDERS',
      params: { name: 'Synthetic Leasing GmbH' },
    });

    // The customer's default bill-to is the payer too.
    await prisma.customer.update({
      where: { id: party.customerId },
      data: { default_bill_to_customer_id: payer.id },
    });
    await createOrder(admin, intake(party)).expect(400);
    expect(await orderCount(party.vehicleId)).toBe(0);
  });

  it('WHEN a role that may not override sends a reason THEN it gets 403', async () => {
    const party = await createParty();
    const payer = await createPayer();
    const res = await createOrder(
      admin,
      intake(party, { billToCustomerId: payer.id, ...override }),
    ).expect(403);
    expect(res.body.code).toBe('CUSTOMER_BLOCK_OVERRIDE_FORBIDDEN');
    expect(await orderCount(party.vehicleId)).toBe(0);
  });

  it('WHEN the owner gives a reason THEN the order and later the invoice are possible', async () => {
    const { payer, orderId } = await exceptedOrder();
    expect(await exceptions(orderId)).toHaveLength(1);
    const detail = await as(
      admin,
      api().get(`/api/workshop/orders/${orderId}`),
    ).expect(200);
    expect(detail.body.block_exception_customer_ids).toEqual([payer.id]);

    const draftId = await invoiceDraft(orderId);
    await as(admin, api().patch(`/api/invoices/${draftId}/issue`)).expect(200);
  });

  it('WHEN the block changes after the exception THEN the invoice is refused again', async () => {
    const { payer, orderId } = await exceptedOrder();
    const draftId = await invoiceDraft(orderId);
    await prisma.customer.update({
      where: { id: payer.id },
      data: { block_reason: 'Neue offene Rechnung' },
    });
    const res = await as(
      admin,
      api().patch(`/api/invoices/${draftId}/issue`),
    ).expect(400);
    expect(res.body.code).toBe('CUSTOMER_BLOCKED_INVOICING');
  });

  it('WHEN the payer is changed to a blocked company THEN it is refused unless the owner gives a reason', async () => {
    const party = await createParty();
    const order = await createOrder(admin, intake(party)).expect(201);
    const payer = await createPayer();
    const change = (auth: string, extra: Record<string, unknown> = {}) =>
      as(auth, api().patch(`/api/workshop/orders/${order.body.id}`)).send({
        billToCustomerId: payer.id,
        ...extra,
      });

    const refused = await change(admin).expect(400);
    expect(refused.body.code).toBe('CUSTOMER_PAYER_BLOCKED_ORDERS');
    await change(admin, override).expect(403);
    await change(owner, override).expect(200);
    expect(await exceptions(order.body.id)).toHaveLength(1);
  });

  it('WHEN an appointment booked before the block is checked in THEN the payer block is asked', async () => {
    const payer = await createPayer('NONE');
    const { party, orderId } = await bookAppointment(payer.id);
    await setBlock(payer.id, 'ALL');
    const checkIn = intake(party, { scheduledOrderId: orderId });

    const refused = await createOrder(owner, checkIn).expect(400);
    expect(refused.body.code).toBe('CUSTOMER_PAYER_BLOCKED_ORDERS');
    const stillBooked = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: orderId },
    });
    expect(stillBooked.status).toBe('SCHEDULED');

    const res = await createOrder(owner, { ...checkIn, ...override }).expect(
      201,
    );
    expect(res.body).toMatchObject({ id: orderId, status: 'INTAKE' });
    expect(await exceptions(orderId)).toHaveLength(1);
  });

  it('WHEN another payer is chosen at check-in THEN the appointment is taken over with that payer', async () => {
    const payer = await createPayer('NONE');
    const { party, orderId } = await bookAppointment(payer.id);
    await setBlock(payer.id, 'ALL');
    const other = await createPayer('NONE');
    await prisma.workshopOrder.update({
      where: { id: orderId },
      data: {
        payer_order_number: 'PO-1',
        payer_approval_number: 'FR-77',
        payer_approval_limit_cents: 50_000,
        payer_approval_name: 'Synthetic Approver',
        payer_approval_recorded_at: new Date(),
      },
    });

    const res = await createOrder(
      admin,
      intake(party, {
        scheduledOrderId: orderId,
        billToCustomerId: other.id,
      }),
    ).expect(201);
    expect(res.body).toMatchObject({
      id: orderId,
      status: 'INTAKE',
      bill_to_customer_id: other.id,
    });
    const takenOver = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: orderId },
    });
    expect(takenOver).toMatchObject({
      payer_order_number: null,
      payer_approval_number: null,
      payer_approval_limit_cents: null,
      payer_approval_name: null,
      payer_approval_recorded_at: null,
    });
  });

  it('WHEN removing the payer would make a blocked customer pay THEN it is refused unless the owner gives a reason', async () => {
    const party = await createParty();
    const payer = await createPayer('NONE');
    const order = await createOrder(
      admin,
      intake(party, { billToCustomerId: payer.id }),
    ).expect(201);
    await setBlock(party.customerId, 'ALL');
    const remove = (auth: string, extra: Record<string, unknown> = {}) =>
      as(auth, api().patch(`/api/workshop/orders/${order.body.id}`)).send({
        billToCustomerId: null,
        ...extra,
      });

    const refused = await remove(admin).expect(400);
    expect(refused.body.code).toBe('CUSTOMER_PAYER_BLOCKED_ORDERS');
    await remove(owner, override).expect(200);
    expect(await exceptions(order.body.id)).toHaveLength(1);
  });

  it('WHEN customer and payer are both blocked THEN the exception writes two audit entries', async () => {
    const party = await createParty('ALL');
    const payer = await createPayer();
    const order = await createOrder(
      owner,
      intake(party, { billToCustomerId: payer.id, ...override }),
    ).expect(201);
    const customers = (await exceptions(order.body.id)).map(
      (row) => (row.after as { customer_id: string }).customer_id,
    );
    expect(customers.sort()).toEqual([party.customerId, payer.id].sort());
  });
});
