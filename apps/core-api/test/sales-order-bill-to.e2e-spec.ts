import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTenantsAndApp,
  createCompanyPayer,
  createOrderForNewVehicle,
} from './bill-to-test-utils.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';

describe('Stored invoice recipient on both order types (e2e, AUT-3337)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let foreignTenantId: string;
  let token: string;
  let ordererId: string;
  let payerId: string;
  let foreignCustomerId: string;

  const api = () => request(app.getHttpServer());
  const asAdmin = (req: request.Test) =>
    req.set('Authorization', `Bearer ${token}`);

  const createOrder = (extra: Record<string, unknown> = {}) =>
    asAdmin(api().post('/api/sales-orders')).send({
      customer_id: ordererId,
      items: [{ description: 'Fußmatten', quantity: 1, unit_price: 50 }],
      ...extra,
    });

  const createInvoice = (orderId: string) =>
    asAdmin(api().post(`/api/sales-orders/${orderId}/create-invoice`)).send({});

  const setPayer = (data: Record<string, unknown>) =>
    prisma.customer.update({ where: { id: payerId }, data });

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const auth = app.get(AuthService);
    const tenant = await createTestTenant(basePrisma, 'aut-3337');
    tenantId = tenant.tenantId;
    const foreign = await createTestTenant(basePrisma, 'aut-3337-foreign');
    foreignTenantId = foreign.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    token = createTestAuthToken(auth, tenant);
    await resolveTestMainSiteId(prisma, tenantId);
    await seedReadySellerAndAccountingProfile(basePrisma, tenantId);
    ordererId = (await seedInvoiceReadyCustomer(basePrisma, tenantId)).id;
    payerId = (await createCompanyPayer(prisma, tenantId, 'Bau')).id;
    await prisma.customer.update({
      where: { id: ordererId },
      data: { default_bill_to_customer_id: payerId },
    });
    foreignCustomerId = (
      await seedInvoiceReadyCustomer(basePrisma, foreignTenantId)
    ).id;
  });

  afterEach(async () => {
    await setPayer({ block_level: 'NONE', block_reason: null });
  });

  afterAll(async () => {
    await cleanupTenantsAndApp(app, basePrisma, [tenantId, foreignTenantId]);
  });

  it('WHEN the customer has a stored recipient THEN the sales invoice goes to it with its payment terms', async () => {
    const order = await createOrder().expect(201);
    expect(order.body.bill_to_customer_id).toBe(payerId);
    expect(order.body.bill_to_customer.company_name).toBe('Synthetic Bau GmbH');

    const draft = await createInvoice(order.body.id).expect(201);
    expect(draft.body.customer_id).toBe(payerId);
    const detail = await asAdmin(
      api().get(`/api/sales/invoices/${draft.body.id}`),
    ).expect(200);
    expect(detail.body.sales_order.customer).toMatchObject({
      id: ordererId,
      last_name: 'Mustermann',
    });

    await asAdmin(
      api().put(`/api/sales/invoices/${draft.body.id}/finalize`),
    ).expect(200);
    const issued = await prisma.invoice.findFirstOrThrow({
      where: { id: draft.body.id, tenant_id: tenantId },
    });
    const snapshot = issued.snapshot as Record<string, any>;
    expect(snapshot.customer.company_name).toBe('Synthetic Bau GmbH');
    expect(snapshot.payment_terms.days).toBe(30);
  });

  it('WHEN the customer has a stored recipient THEN the workshop order takes it over too', async () => {
    const order = await createOrderForNewVehicle({
      app,
      prisma,
      tenantId,
      token,
      customerId: ordererId,
    });
    expect(order.body.bill_to_customer_id).toBe(payerId);
  });

  it('WHEN a leased car is added or removed after creation THEN the recipient follows it', async () => {
    const lessorId = (await createCompanyPayer(prisma, tenantId, 'Leasing')).id;
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        vin: `WVW${randomUUID().replace(/-/g, '').slice(0, 14).toUpperCase()}`,
        make: 'VW',
        model: 'Golf',
        year: 2023,
        customer_id: ordererId,
      },
    });
    await prisma.vehicleParty.create({
      data: {
        tenant_id: tenantId,
        vehicle_id: vehicle.id,
        customer_id: lessorId,
        role: 'LEASING',
      },
    });
    const order = await createOrder().expect(201);
    expect(order.body.bill_to_customer_id).toBe(payerId);
    const setCar = (vehicleId: string | null) =>
      asAdmin(api().patch(`/api/sales-orders/${order.body.id}`))
        .send({ vehicle_id: vehicleId })
        .expect(200);

    const added = await setCar(vehicle.id);
    expect(added.body.bill_to_customer_id).toBe(lessorId);
    const removed = await setCar(null);
    expect(removed.body.bill_to_customer_id).toBe(payerId);
  });

  it('WHEN the recipient is removed on the order THEN the customer is billed', async () => {
    const order = await createOrder().expect(201);

    await asAdmin(api().patch(`/api/sales-orders/${order.body.id}`))
      .send({ billToCustomerId: null })
      .expect(200);

    const draft = await createInvoice(order.body.id).expect(201);
    expect(draft.body.customer_id).toBe(ordererId);
  });

  it('WHEN an invoice draft exists THEN the recipient of the order is locked', async () => {
    const order = await createOrder().expect(201);
    await createInvoice(order.body.id).expect(201);

    await asAdmin(api().patch(`/api/sales-orders/${order.body.id}`))
      .send({ billToCustomerId: null })
      .expect(409);
  });

  it('WHEN the recipient is blocked for orders THEN the sales order is refused', async () => {
    await setPayer({ block_level: 'ALL', block_reason: 'Zahlungsverzug' });

    const response = await createOrder().expect(400);

    expect(response.body.code).toBe('CUSTOMER_PAYER_BLOCKED_ORDERS');
  });

  it('WHEN the recipient is blocked for invoicing THEN the draft cannot be issued', async () => {
    const order = await createOrder().expect(201);
    const draft = await createInvoice(order.body.id).expect(201);
    await setPayer({
      block_level: 'INVOICING',
      block_reason: 'Zahlungsverzug',
    });

    const response = await asAdmin(
      api().put(`/api/sales/invoices/${draft.body.id}/finalize`),
    ).expect(400);
    expect(response.body.code).toBe('CUSTOMER_BLOCKED_INVOICING');
  });

  it('WHEN the recipient belongs to another tenant THEN the order is refused', async () => {
    const response = await createOrder({
      billToCustomerId: foreignCustomerId,
    }).expect(400);

    expect(response.body.code).toBe('CUSTOMER_BILL_TO_NOT_FOUND');
  });
});
