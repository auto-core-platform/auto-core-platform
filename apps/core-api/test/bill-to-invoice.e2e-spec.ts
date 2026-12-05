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
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Invoice issued to the bill-to customer (AUT-1171, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let foreignTenantId: string;
  let token: string;
  let foreignToken: string;
  let ordererId: string;
  let payerId: string;

  const api = () => request(app.getHttpServer());
  const asAdmin = (req: request.Test) =>
    req.set('Authorization', `Bearer ${token}`);

  async function createPayer(extra: Record<string, unknown> = {}) {
    return prisma.customer.create({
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
        payment_terms_days: 30,
        ...extra,
      },
    });
  }

  async function completedOrder(billToCustomerId?: string) {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        vin: `WVW${randomUUID().replace(/-/g, '').slice(0, 14).toUpperCase()}`,
        make: 'VW',
        model: 'Golf',
        year: 2022,
        customer_id: ordererId,
      },
    });
    const order = await asAdmin(api().post('/api/workshop/orders'))
      .send({
        customerId: ordererId,
        vehicleId: vehicle.id,
        odometer: 1000,
        fuelLevel: 50,
        ...(billToCustomerId ? { billToCustomerId } : {}),
      })
      .expect(201);
    const task = await asAdmin(
      api().post(`/api/workshop/orders/${order.body.id}/tasks`),
    )
      .send({ title: 'Replace brake pads' })
      .expect(201);
    await asAdmin(
      api().patch(
        `/api/workshop/orders/${order.body.id}/tasks/${task.body.id}/line-items`,
      ),
    )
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
    await asAdmin(
      api().patch(
        `/api/workshop/orders/${order.body.id}/tasks/${task.body.id}`,
      ),
    )
      .send({ status: 'DONE' })
      .expect(200);
    return order.body.id as string;
  }

  const createDraft = (orderId: string) =>
    asAdmin(api().post('/api/invoices/drafts')).send({
      workshopOrderId: orderId,
    });

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const auth = app.get(AuthService);
    const tenant = await createTestTenant(basePrisma, 'aut-1171');
    tenantId = tenant.tenantId;
    const foreign = await createTestTenant(basePrisma, 'aut-1171-foreign');
    foreignTenantId = foreign.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    token = createTestAuthToken(auth, tenant);
    foreignToken = createTestAuthToken(auth, foreign);
    await seedReadySellerAndAccountingProfile(basePrisma, tenantId);
    ordererId = (await seedInvoiceReadyCustomer(basePrisma, tenantId)).id;
    payerId = (await createPayer()).id;
  });

  afterAll(async () => {
    for (const id of [tenantId, foreignTenantId]) {
      if (basePrisma && id) await cleanupTestTenantGraph(basePrisma, id);
    }
    if (app) await teardownTestApp(app);
  });

  it('issues the invoice to the bill-to customer and keeps the order customer as ordering customer', async () => {
    const orderId = await completedOrder(payerId);
    const draft = await createDraft(orderId).expect(201);
    expect(draft.body.customer_id).toBe(payerId);

    await asAdmin(api().patch(`/api/invoices/${draft.body.id}/issue`)).expect(
      200,
    );
    const issued = await prisma.invoice.findFirstOrThrow({
      where: { id: draft.body.id, tenant_id: tenantId },
    });
    const snapshot = issued.snapshot as Record<string, any>;
    expect(issued.customer_id).toBe(payerId);
    expect(snapshot.customer).toMatchObject({
      company_name: 'Synthetic Leasing GmbH',
    });
    expect(snapshot.customer.email).toMatch(/@leasing\.example$/);
    expect(snapshot.customer.email).not.toBe('max@example.com');
    expect(snapshot.ordering_customer).toMatchObject({
      first_name: 'Max',
      last_name: 'Mustermann',
    });
    expect(snapshot.ordering_customer).not.toHaveProperty('email');
    expect(snapshot.payment_terms.days).toBe(30);
    expect(snapshot.vehicle).toMatchObject({ make: 'VW', model: 'Golf' });
  });

  it('keeps the finalised snapshot unchanged when the bill-to data changes later', async () => {
    const orderId = await completedOrder(payerId);
    const draft = await createDraft(orderId).expect(201);
    await asAdmin(api().patch(`/api/invoices/${draft.body.id}/issue`)).expect(
      200,
    );
    const before = (
      await prisma.invoice.findFirstOrThrow({ where: { id: draft.body.id } })
    ).snapshot;

    await prisma.customer.update({
      where: { id: payerId },
      data: { company_name: 'Renamed GmbH', email: 'other@leasing.example' },
    });
    await prisma.customer.update({
      where: { id: ordererId },
      data: { last_name: 'Changed' },
    });

    const after = (
      await prisma.invoice.findFirstOrThrow({ where: { id: draft.body.id } })
    ).snapshot;
    expect(after).toEqual(before);
    await prisma.customer.update({
      where: { id: payerId },
      data: {
        company_name: 'Synthetic Leasing GmbH',
        email: `billing-${randomUUID()}@leasing.example`,
      },
    });
    await prisma.customer.update({
      where: { id: ordererId },
      data: { last_name: 'Mustermann' },
    });
  });

  it('issues exactly as before without a bill-to', async () => {
    const orderId = await completedOrder();
    const draft = await createDraft(orderId).expect(201);
    expect(draft.body.customer_id).toBe(ordererId);
    await asAdmin(api().patch(`/api/invoices/${draft.body.id}/issue`)).expect(
      200,
    );
    const issued = await prisma.invoice.findFirstOrThrow({
      where: { id: draft.body.id },
    });
    const snapshot = issued.snapshot as Record<string, any>;
    expect(snapshot.customer.email).toBe('max@example.com');
    expect(snapshot).not.toHaveProperty('ordering_customer');
  });

  it('warns at the order and refuses finalisation when the bill-to customer is blocked', async () => {
    const blocked = await createPayer({
      block_level: 'INVOICING',
      block_reason: 'Open balance',
    });
    const orderId = await completedOrder(blocked.id);

    const order = await asAdmin(
      api().get(`/api/workshop/orders/${orderId}`),
    ).expect(200);
    expect(order.body.bill_to_customer).toMatchObject({
      id: blocked.id,
      block_level: 'INVOICING',
      block_reason: 'Open balance',
    });

    const draft = await createDraft(orderId).expect(201);
    await asAdmin(api().patch(`/api/invoices/${draft.body.id}/issue`)).expect(
      400,
    );
    const stored = await prisma.invoice.findFirstOrThrow({
      where: { id: draft.body.id },
    });
    expect(stored.status).toBe('DRAFT');
  });

  it('refuses to issue a draft whose payer no longer matches the order bill-to', async () => {
    const orderId = await completedOrder(payerId);
    const draft = await createDraft(orderId).expect(201);
    const otherPayer = await createPayer();
    await asAdmin(api().patch(`/api/workshop/orders/${orderId}`))
      .send({ billToCustomerId: otherPayer.id })
      .expect(200);

    const res = await asAdmin(
      api().patch(`/api/invoices/${draft.body.id}/issue`),
    ).expect(409);
    expect(res.body.code ?? res.body.message?.code).toBe(
      'INVOICE_BILL_TO_CHANGED',
    );
    const stored = await prisma.invoice.findFirstOrThrow({
      where: { id: draft.body.id },
    });
    expect(stored.status).toBe('DRAFT');
  });

  it('does not expose the invoice to another tenant', async () => {
    const orderId = await completedOrder(payerId);
    const draft = await createDraft(orderId).expect(201);
    await api()
      .patch(`/api/invoices/${draft.body.id}/issue`)
      .set('Authorization', `Bearer ${foreignToken}`)
      .expect(404);
  });
});
