import { bootstrapE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  createSiteMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';

describe('Sale without customer data (e2e, AUT-3368)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let admin: string;
  let tech: string;
  let walkInId: string;
  let legalEntityId: string;

  beforeAll(async () => {
    const booted = await bootstrapE2eApp();
    app = booted.app;
    const { basePrisma } = booted;
    tenant = await createTestTenant(basePrisma);
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    const auth = app.get(AuthService);
    admin = `Bearer ${createTestAuthToken(auth, tenant)}`;
    tech = await createSiteMemberBearer(
      basePrisma,
      auth,
      tenant,
      'TECH',
      await resolveTestMainSiteId(prisma, tenant.tenantId),
    );
    await seedReadySellerAndAccountingProfile(prisma, tenant.tenantId);
    legalEntityId = (
      await prisma.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenant.tenantId },
        select: { id: true },
      })
    ).id;
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  const api = () => request(app.getHttpServer());

  const walkIn = (bearer: string) =>
    api()
      .post('/api/sales-orders/walk-in-customer')
      .set('Authorization', bearer);

  /** A walk-in order with one free line of this net price (20 % VAT) and its invoice draft request. */
  const orderAndInvoice = async (net: number) => {
    const order = await api()
      .post('/api/sales-orders')
      .set('Authorization', admin)
      .send({
        customer_id: walkInId,
        items: [{ description: 'Wischerblatt', quantity: 1, unit_price: net }],
      })
      .expect(201);
    return api()
      .post(`/api/sales-orders/${order.body.id}/create-invoice`)
      .set('Authorization', admin);
  };

  const finalize = (invoiceId: string) =>
    api()
      .put(`/api/sales/invoices/${invoiceId}/finalize`)
      .set('Authorization', admin);

  it('WHEN a walk-in sale starts twice THEN one system customer per tenant answers with the AT limit', async () => {
    const first = await walkIn(admin).expect(200);
    const second = await walkIn(admin).expect(200);

    walkInId = first.body.customer.id;
    expect(second.body.customer.id).toBe(walkInId);
    expect(first.body).toMatchObject({
      limitGross: '400.00',
      countryIso: 'AT',
      customer: { is_walk_in: true },
    });
    expect(
      await prisma.customer.count({
        where: { tenant_id: tenant.tenantId, is_walk_in: true },
      }),
    ).toBe(1);
  });

  it('WHEN a role without sales orders asks THEN it gets 403', async () => {
    await walkIn(tech).expect(403);
  });

  it('WHEN customers are listed or searched THEN the walk-in customer is not among them', async () => {
    for (const path of [
      '/api/customers',
      '/api/customers?search=Laufkundschaft',
      '/api/workshop/search?q=Laufkundschaft',
    ]) {
      const response = await api()
        .get(path)
        .set('Authorization', admin)
        .expect(200);
      expect(JSON.stringify(response.body)).not.toContain(walkInId);
    }
  });

  it('WHEN somebody deletes, edits or blocks the walk-in customer THEN it is refused', async () => {
    for (const attempt of [
      () => api().delete(`/api/customers/${walkInId}`),
      () =>
        api().patch(`/api/customers/${walkInId}`).send({ block_level: 'ALL' }),
    ]) {
      const response = await attempt().set('Authorization', admin).expect(409);
      expect(response.body.code).toBe('WALK_IN_CUSTOMER_PROTECTED');
    }
  });

  it('WHEN the total is 400,00 gross THEN the invoice is issued without a recipient', async () => {
    const draft = await orderAndInvoice(333.33);
    expect(draft.status).toBe(201);

    const issued = await finalize(draft.body.id).expect(200);

    const stored = await prisma.invoice.findFirstOrThrow({
      where: { id: issued.body.id, tenant_id: tenant.tenantId },
    });
    expect(stored.total_gross.toFixed(2)).toBe('400.00');
    expect(stored.invoice_number).toBeTruthy();
    expect(stored.snapshot).toMatchObject({ customer: { walk_in: true } });
  });

  it('WHEN a walk-in invoice is open THEN it is an open item and no customer is owing it', async () => {
    const draft = await orderAndInvoice(10);
    const issued = await finalize(draft.body.id).expect(200);
    const receivables = (path: string) =>
      api().get(path).set('Authorization', admin).expect(200);

    const items = await receivables('/api/finance/receivables');
    const customers = await receivables('/api/finance/receivables/customers');

    expect(JSON.stringify(items.body)).toContain(issued.body.id);
    expect(JSON.stringify(customers.body)).not.toContain(walkInId);
  });

  it('WHEN the total is 400,01 gross THEN no invoice draft is created', async () => {
    const response = await orderAndInvoice(333.34);

    expect(response.status).toBe(422);
    expect(response.body.code).toBe('WALK_IN_LIMIT_EXCEEDED');
  });

  it('WHEN the business lowers the limit THEN issuing holds it, and it cannot be raised', async () => {
    const draft = await orderAndInvoice(100);
    expect(draft.status).toBe(201);
    const setLimit = (smallAmountInvoiceLimit: number) =>
      api()
        .patch(`/api/legal-entities/${legalEntityId}`)
        .set('Authorization', admin)
        .send({ smallAmountInvoiceLimit });

    const raised = await setLimit(400.01).expect(422);
    expect(raised.body.code).toBe('SMALL_AMOUNT_LIMIT_TOO_HIGH');
    await setLimit(50).expect(200);
    const refused = await finalize(draft.body.id).expect(422);

    expect(refused.body.code).toBe('WALK_IN_LIMIT_EXCEEDED');
  });
});
