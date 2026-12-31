import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  draftItemPayload,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import {
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(120000);

/** AUT-4520: "sofort" or "auf Rechnung", who may grant it, and the optional credit limit. */
describe('Customer payment mode and credit limit (e2e, AUT-4520)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let basePrisma: PrismaService;
  let tenant: TestTenantResult;
  let siteId: string;
  let adminBearer: string;
  let salesBearer: string;
  let accountingBearer: string;

  const http = () => request(app.getHttpServer());
  const storedCustomer = (id: string) =>
    prisma.customer.findFirstOrThrow({
      where: { id, tenant_id: tenant.tenantId },
    });

  /** Invoice-ready, and without a mode of its own unless `data` names one, so the company default applies. */
  const newCustomer = async (data: object = {}) => {
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: 'Max',
        last_name: 'Mustermann',
        address_street: 'Kundenstraße 2',
        address_zip: '1020',
        address_city: 'Wien',
        address_country: 'AT',
        ...data,
      },
    });
    return customer.id;
  };

  /** Draft sales order over `net` EUR (20 % VAT). */
  const createOrder = async (customerId: string, net: number) => {
    const res = await http()
      .post('/api/sales-orders')
      .set('Authorization', adminBearer)
      .send({
        customer_id: customerId,
        items: [{ description: 'Ölfilter', quantity: 1, unit_price: net }],
      })
      .expect(201);
    return res.body.id as string;
  };
  const patchOrder = (orderId: string, body: object, bearer = salesBearer) =>
    http()
      .patch(`/api/sales-orders/${orderId}`)
      .set('Authorization', bearer)
      .send(body);
  const createDraft = async (orderId: string) => {
    const res = await http()
      .post(`/api/sales-orders/${orderId}/create-invoice`)
      .set('Authorization', adminBearer)
      .expect(201);
    const read = await http()
      .get(`/api/sales/invoices/${res.body.id}`)
      .set('Authorization', adminBearer)
      .expect(200);
    return read.body as { id: string; due_date: string; date: string };
  };
  const finalize = (invoiceId: string) =>
    http()
      .put(`/api/sales/invoices/${invoiceId}/finalize`)
      .set('Authorization', adminBearer)
      .expect(200);

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get<PrismaService>(PrismaService);
    tenant = await createTestTenant(basePrisma);
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    const auth = app.get(AuthService);
    adminBearer = `Bearer ${createTestAuthToken(auth, tenant)}`;
    for (const role of ['SALES', 'ACCOUNTING'] as const) {
      const bearer = await createMemberBearer(basePrisma, auth, tenant, role);
      const user = await basePrisma.user.update({
        where: {
          firebaseUid: `e2e-${role.toLowerCase()}-${tenant.tenantId}`,
        },
        data: { active_site_id: siteId },
      });
      await prisma.siteMembership.create({
        data: { tenant_id: tenant.tenantId, user_id: user.id, site_id: siteId },
      });
      if (role === 'SALES') salesBearer = bearer;
      else accountingBearer = bearer;
    }
    await seedReadySellerAndAccountingProfile(prisma, tenant.tenantId);
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  it('WHEN a new company creates a customer THEN the customer pays immediately, and own days mean on account', async () => {
    const res = await http()
      .post('/api/customers')
      .set('Authorization', salesBearer)
      .send({ first_name: 'Neu', last_name: 'Kunde' })
      .expect(201);
    expect((await storedCustomer(res.body.id)).payment_mode).toBe('IMMEDIATE');

    const imported = await prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: 'Mit',
        last_name: 'Ziel',
        payment_terms_days: 30,
      },
    });
    expect(imported.payment_mode).toBe('ON_ACCOUNT');
  });

  it('WHEN ACCOUNTING sets own days on a "sofort" customer without naming the mode THEN the customer is on account', async () => {
    const id = await newCustomer({ payment_mode: 'IMMEDIATE' });
    const res = await http()
      .patch(`/api/customers/${id}/payment-terms`)
      .set('Authorization', accountingBearer)
      .send({ payment_terms_days: 30 })
      .expect(200);
    expect(res.body.payment_mode).toBe('ON_ACCOUNT');
  });

  it('WHEN the company sets "auf Rechnung" for new customers THEN new ones follow and old ones stay', async () => {
    const before = await newCustomer();
    const res = await http()
      .patch('/api/finance/settings')
      .set('Authorization', adminBearer)
      .send({ default_customer_payment_mode: 'ON_ACCOUNT' })
      .expect(200);
    expect(res.body.default_customer_payment_mode).toBe('ON_ACCOUNT');

    const after = await newCustomer();
    expect((await storedCustomer(after)).payment_mode).toBe('ON_ACCOUNT');
    expect((await storedCustomer(before)).payment_mode).toBe('IMMEDIATE');

    await http()
      .patch('/api/finance/settings')
      .set('Authorization', salesBearer)
      .send({ default_customer_payment_mode: 'IMMEDIATE' })
      .expect(403);
  });

  it.each([{ payment_mode: 'ON_ACCOUNT' }, { credit_limit: 5000 }])(
    'WHEN SALES sends %j THEN both routes and the create answer 403 and nothing changes',
    async (body) => {
      const id = await newCustomer({
        payment_mode: 'IMMEDIATE',
        credit_limit: null,
      });
      await http()
        .patch(`/api/customers/${id}/payment-terms`)
        .set('Authorization', salesBearer)
        .send(body)
        .expect(403);
      const res = await http()
        .patch(`/api/customers/${id}`)
        .set('Authorization', salesBearer)
        .send(body)
        .expect(403);
      expect(res.body.code).toBe('CUSTOMER_PAYMENT_TERMS_FORBIDDEN');
      await http()
        .post('/api/customers')
        .set('Authorization', salesBearer)
        .send({ first_name: 'Sales', last_name: 'Grant', ...body })
        .expect(403);
      const stored = await storedCustomer(id);
      expect(stored.payment_mode).toBe('IMMEDIATE');
      expect(stored.credit_limit).toBeNull();
    },
  );

  it('WHEN ACCOUNTING grants "auf Rechnung" with a limit THEN SALES can read it', async () => {
    const id = await newCustomer({ payment_mode: 'IMMEDIATE' });
    await http()
      .patch(`/api/customers/${id}/payment-terms`)
      .set('Authorization', accountingBearer)
      .send({
        payment_mode: 'ON_ACCOUNT',
        payment_terms_days: 30,
        credit_limit: 2000,
      })
      .expect(200);
    const read = await http()
      .get(`/api/customers/${id}`)
      .set('Authorization', salesBearer)
      .expect(200);
    expect(read.body).toMatchObject({
      payment_mode: 'ON_ACCOUNT',
      payment_terms_days: 30,
      credit_limit: '2000',
    });
  });

  it('WHEN a "sofort" customer is invoiced THEN it is due on the invoice day, also after a later due date was tried', async () => {
    const id = await newCustomer({ payment_mode: 'IMMEDIATE' });
    const draft = await createDraft(await createOrder(id, 100));
    expect(draft.due_date).toBe(draft.date);

    const later = new Date(new Date(draft.date).getTime() + 30 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const stored = await prisma.invoice.findFirstOrThrow({
      where: { id: draft.id, tenant_id: tenant.tenantId },
      include: { items: true },
    });
    const rejected = await http()
      .patch(`/api/sales/invoices/${draft.id}`)
      .set('Authorization', adminBearer)
      .send({
        customerId: id,
        dueDate: later,
        expectedUpdatedAt: stored.updatedAt.toISOString(),
        items: draftItemPayload(stored.items),
      })
      .expect(422);
    expect(rejected.body.code).toBe('INVOICE_DUE_DATE_PAYS_IMMEDIATELY');

    const issued = await finalize(draft.id);
    expect(issued.body.due_date.slice(0, 10)).toBe(
      issued.body.date.slice(0, 10),
    );
    expect(issued.body.payment_terms).toEqual({
      days: 0,
      text: 'Zahlbar sofort ohne Abzug.',
    });
  });

  it('WHEN an "auf Rechnung" customer is invoiced THEN it is due after the own days', async () => {
    const id = await newCustomer({
      payment_mode: 'ON_ACCOUNT',
      payment_terms_days: 30,
    });
    const draft = await createDraft(await createOrder(id, 100));
    const issued = await finalize(draft.id);
    const days =
      (Date.parse(issued.body.due_date) - Date.parse(issued.body.date)) /
      86_400_000;
    expect(Math.round(days)).toBe(30);
  });

  it('WHEN an order goes above the limit THEN confirming needs a reason, which is logged', async () => {
    const id = await newCustomer({
      payment_mode: 'ON_ACCOUNT',
      credit_limit: 500,
    });
    // Open invoice 120.00 and one confirmed order 240.00.
    const invoiced = await createDraft(await createOrder(id, 100));
    await finalize(invoiced.id);
    await patchOrder(await createOrder(id, 200), {
      status: 'CONFIRMED',
    }).expect(200);

    const order = await createOrder(id, 150);
    const warned = await patchOrder(order, { status: 'CONFIRMED' }).expect(409);
    expect(warned.body).toMatchObject({
      code: 'CUSTOMER_CREDIT_LIMIT_EXCEEDED',
      params: { limit: '500.00', used: '360.00', documentAmount: '180.00' },
    });
    const untouched = await prisma.salesOrder.findFirstOrThrow({
      where: { id: order, tenant_id: tenant.tenantId },
    });
    expect(untouched.status).toBe('DRAFT');

    await patchOrder(order, {
      status: 'CONFIRMED',
      creditLimitReason: 'Stammkunde, Zahlung zugesagt',
    }).expect(200);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: {
        tenant_id: tenant.tenantId,
        entity_id: order,
        source: 'credit_limit_override',
      },
    });
    expect(audit.actor_user_id).toBeTruthy();
    expect(audit.after).toMatchObject({
      reason: 'Stammkunde, Zahlung zugesagt',
      limit: '500.00',
      used: '360.00',
      documentAmount: '180.00',
    });

    // Handover of the goods warns again, without counting the order twice.
    await patchOrder(order, { status: 'IN_PROGRESS' }).expect(200);
    const handover = await patchOrder(order, { status: 'COMPLETED' }).expect(
      409,
    );
    expect(handover.body.params).toEqual({
      limit: '500.00',
      used: '360.00',
      documentAmount: '180.00',
      currency: 'EUR',
    });
  });

  it('WHEN an order is delivered but not invoiced THEN it still counts (AUT-4530)', async () => {
    const id = await newCustomer({
      payment_mode: 'ON_ACCOUNT',
      credit_limit: 300,
    });
    await prisma.salesOrder.update({
      where: { id: await createOrder(id, 200) },
      data: { status: 'DELIVERED' },
      select: { id: true },
    });

    const warned = await patchOrder(await createOrder(id, 100), {
      status: 'CONFIRMED',
    }).expect(409);
    expect(warned.body).toMatchObject({
      code: 'CUSTOMER_CREDIT_LIMIT_EXCEEDED',
      params: { limit: '300.00', used: '240.00', documentAmount: '120.00' },
    });
  });

  it('WHEN a draft order above the limit is invoiced directly THEN it needs a reason, which is logged', async () => {
    const id = await newCustomer({
      payment_mode: 'ON_ACCOUNT',
      credit_limit: 100,
    });
    const order = await createOrder(id, 150);
    const invoice = (body: object) =>
      request(app.getHttpServer())
        .post(`/api/sales-orders/${order}/create-invoice`)
        .set('Authorization', adminBearer)
        .send(body);

    const warned = await invoice({}).expect(409);
    expect(warned.body).toMatchObject({
      code: 'CUSTOMER_CREDIT_LIMIT_EXCEEDED',
      params: { limit: '100.00', used: '0.00', documentAmount: '180.00' },
    });
    const untouched = await prisma.salesOrder.findFirstOrThrow({
      where: { id: order, tenant_id: tenant.tenantId },
      include: { invoice: true },
    });
    expect(untouched).toMatchObject({ status: 'DRAFT', invoice: null });

    await invoice({ creditLimitReason: 'Barzahlung an der Kasse' }).expect(201);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: {
        tenant_id: tenant.tenantId,
        entity_id: order,
        source: 'credit_limit_override',
      },
    });
    expect(audit.after).toMatchObject({ reason: 'Barzahlung an der Kasse' });
  });

  it('WHEN a workshop order is open for the payer THEN it counts, although someone else drives the car', async () => {
    const payer = await newCustomer({
      payment_mode: 'ON_ACCOUNT',
      credit_limit: 100,
    });
    const driver = await newCustomer();
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        customer_id: driver,
        make: 'VW',
        model: 'Golf',
        year: 2020,
      },
    });
    await prisma.workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        order_number: `WO-CL-${vehicle.id.slice(0, 8)}`,
        status: 'IN_PROGRESS',
        customer_id: driver,
        bill_to_customer_id: payer,
        vehicle_id: vehicle.id,
        tasks: {
          create: {
            tenant_id: tenant.tenantId,
            title: 'Service',
            sequence: 1,
            line_items: {
              create: {
                tenant_id: tenant.tenantId,
                type: 'LABOR',
                item_no: 'AW1',
                description: 'Arbeit',
                quantity: 1,
                unit_price: 300,
              },
            },
          },
        },
      },
    });

    const warned = await patchOrder(await createOrder(payer, 10), {
      status: 'CONFIRMED',
    }).expect(409);
    expect(warned.body.params).toMatchObject({
      used: '360.00',
      documentAmount: '12.00',
    });
  });

  it('WHEN the customer has no limit THEN no warning appears', async () => {
    const id = await newCustomer({ payment_mode: 'ON_ACCOUNT' });
    await patchOrder(await createOrder(id, 100000), {
      status: 'CONFIRMED',
    }).expect(200);
  });
});
