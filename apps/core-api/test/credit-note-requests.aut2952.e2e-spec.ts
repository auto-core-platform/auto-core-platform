import { INestApplication } from '@nestjs/common';
import { TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { createRoleBearer, teardownTestSuite } from './helpers/role-session.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import {
  createTestAuthToken,
  createTestTenant,
  createTenantAwarePrisma,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { AuthService } from '../src/auth/auth.service.js';

/** AUT-2952: a service advisor requests a credit note; only the credit-note writers decide it. */
describe('Credit note requests (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantPrisma: PrismaService;
  let tenant: TestTenantResult;
  let admin: string;
  let sales: string;
  let tech: string;
  let accounting: string;
  let customerId: string;
  let siteId: string;

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    prisma = app.get<PrismaService>(PrismaService);
    tenant = await createTestTenant(prisma, 'aut2952');
    tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    admin = createTestAuthToken(app.get(AuthService), tenant);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    await seedReadySellerAndAccountingProfile(prisma, tenant.tenantId);
    customerId = (await seedInvoiceReadyCustomer(prisma, tenant.tenantId)).id;
    const bearer = (role: TenantMemberRole) =>
      createRoleBearer(app, prisma, tenant, siteId, role);
    sales = await bearer(TenantMemberRole.SALES);
    tech = await bearer(TenantMemberRole.TECH);
    accounting = await bearer(TenantMemberRole.ACCOUNTING);
  });

  afterAll(async () => {
    await tenantPrisma.creditNoteRequest.deleteMany();
    await teardownTestSuite(app, prisma, tenant);
  });

  const http = (token: string) => {
    const agent = request(app.getHttpServer());
    const auth = { Authorization: `Bearer ${token}` };
    return {
      get: (url: string) => agent.get(url).set(auth),
      post: (url: string, body: object = {}) =>
        agent.post(url).set(auth).send(body),
      patch: (url: string, body: object) =>
        agent.patch(url).set(auth).send(body),
    };
  };

  /** Issued today by the admin: 2 x 50 net at 20% VAT. */
  async function issuedInvoice() {
    const order = await http(admin)
      .post('/api/sales-orders', {
        customer_id: customerId,
        items: [
          {
            description: 'Oil Filter',
            quantity: 2,
            unit_price: 50,
            tax_rate: 20,
          },
        ],
      })
      .expect(201);
    const draft = await http(admin)
      .post(`/api/sales-orders/${order.body.id}/create-invoice`)
      .expect(201);
    const issued = await request(app.getHttpServer())
      .put(`/api/sales/invoices/${draft.body.id}/finalize`)
      .set('Authorization', `Bearer ${admin}`)
      .expect(200);
    return issued.body as { id: string; items: Array<{ id: string }> };
  }

  const requestUrl = (invoiceId: string) =>
    `/api/invoices/${invoiceId}/credit-note-requests`;

  async function openAmount(invoiceId: string) {
    const res = await http(admin)
      .get(`/api/sales/invoices/${invoiceId}`)
      .expect(200);
    return res.body.outstanding_amount as string;
  }

  it('lets SALES request a position without a number or an effect on the open amount', async () => {
    const invoice = await issuedInvoice();
    const openBefore = await openAmount(invoice.id);

    const created = await http(sales)
      .post(requestUrl(invoice.id), {
        mode: 'PARTIAL',
        reason: ' Filter returned ',
        lines: [{ originalItemId: invoice.items[0].id, quantity: '1.000' }],
      })
      .expect(201);

    expect(created.body).toMatchObject({
      status: 'OPEN',
      reason: 'Filter returned',
      totalGross: '60.00',
      lines: [{ description: 'Oil Filter', quantity: '1.000' }],
      creditNoteId: null,
      creditNumber: null,
    });
    expect(created.body.requestedByName).toContain('sales-');
    expect(openBefore).toBe('120.00');
    expect(await openAmount(invoice.id)).toBe(openBefore);
    expect(
      await tenantPrisma.creditNote.count({
        where: { original_invoice_id: invoice.id },
      }),
    ).toBe(0);

    const list = await http(accounting)
      .get('/api/credit-note-requests')
      .expect(200);
    expect(list.body.data.map((row: { id: string }) => row.id)).toContain(
      created.body.id,
    );
    const context = await http(sales)
      .get(`/api/invoices/${invoice.id}/credit-notes`)
      .expect(200);
    expect(context.body.requests).toEqual([
      expect.objectContaining({ id: created.body.id, status: 'OPEN' }),
    ]);
  });

  it('refuses TECH, and refuses SALES every decision, draft edit and issue (403)', async () => {
    const invoice = await issuedInvoice();
    const body = { mode: 'FULL', reason: 'Complaint' };
    await http(tech).post(requestUrl(invoice.id), body).expect(403);
    await http(tech).get('/api/credit-note-requests').expect(403);
    const created = await http(sales)
      .post(requestUrl(invoice.id), body)
      .expect(201);
    const url = `/api/credit-note-requests/${created.body.id}`;
    await http(sales).post(`${url}/convert`).expect(403);
    await http(sales).post(`${url}/reject`, { reason: 'No' }).expect(403);
    await http(tech).post(`${url}/convert`).expect(403);

    const draft = await http(accounting).post(`${url}/convert`).expect(201);
    await http(sales)
      .patch(`/api/credit-notes/${draft.body.id}`, {
        expectedVersion: 1,
        reason: 'Changed',
      })
      .expect(403);
    await http(sales)
      .post(`/api/credit-notes/${draft.body.id}/finalize`, {
        expectedVersion: 1,
        idempotencyKey: 'aut2952-sales',
      })
      .expect(403);
  });

  it('creates exactly one draft with the requested reason and positions', async () => {
    const invoice = await issuedInvoice();
    const created = await http(sales)
      .post(requestUrl(invoice.id), {
        mode: 'PARTIAL',
        reason: 'Price promise',
        lines: [{ originalItemId: invoice.items[0].id, netAmount: '10.00' }],
      })
      .expect(201);
    const url = `/api/credit-note-requests/${created.body.id}/convert`;

    const results = await Promise.all([
      http(accounting).post(url),
      http(admin).post(url),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
    const draft = results.find((res) => res.status === 201)!.body;
    expect(draft).toMatchObject({
      status: 'DRAFT',
      creditNumber: null,
      reason: 'Price promise',
      totalGross: '12.00',
      items: [
        expect.objectContaining({ originalInvoiceItemId: invoice.items[0].id }),
      ],
    });
    expect(
      await tenantPrisma.creditNote.count({
        where: { original_invoice_id: invoice.id },
      }),
    ).toBe(1);

    const context = await http(sales)
      .get(`/api/invoices/${invoice.id}/credit-notes`)
      .expect(200);
    expect(context.body.requests[0]).toMatchObject({
      status: 'CONVERTED',
      creditNoteId: draft.id,
      creditNoteStatus: 'DRAFT',
    });
  });

  it('rejects with a reason, once, and hides the request from the open list', async () => {
    const invoice = await issuedInvoice();
    const created = await http(sales)
      .post(requestUrl(invoice.id), { mode: 'FULL', reason: 'Complaint' })
      .expect(201);
    const url = `/api/credit-note-requests/${created.body.id}`;
    await http(accounting).post(`${url}/reject`, { reason: '' }).expect(400);
    await http(accounting)
      .post(`${url}/reject`, { reason: '   ' })
      .expect(400);
    const rejected = await http(accounting)
      .post(`${url}/reject`, { reason: 'Already settled' })
      .expect(201);
    expect(rejected.body).toMatchObject({
      status: 'REJECTED',
      rejectionReason: 'Already settled',
    });
    const again = await http(accounting).post(`${url}/convert`).expect(409);
    expect(again.body.code).toBe('CREDIT_NOTE_REQUEST_NOT_OPEN');
    const list = await http(accounting)
      .get('/api/credit-note-requests')
      .expect(200);
    expect(list.body.data.map((row: { id: string }) => row.id)).not.toContain(
      created.body.id,
    );
  });

  it('answers 400 for a blank reason and 404 across tenants', async () => {
    const invoice = await issuedInvoice();
    await http(sales)
      .post(requestUrl(invoice.id), { mode: 'FULL', reason: '   ' })
      .expect(400);

    const other = await createTestTenant(prisma, 'aut2952-other');
    const otherAdmin = createTestAuthToken(app.get(AuthService), other);
    const created = await http(sales)
      .post(requestUrl(invoice.id), { mode: 'FULL', reason: 'Complaint' })
      .expect(201);
    await http(otherAdmin)
      .post(`/api/credit-note-requests/${created.body.id}/convert`)
      .expect(404);
    await http(otherAdmin)
      .post(requestUrl(invoice.id), { mode: 'FULL', reason: 'Complaint' })
      .expect(404);
  });
});
