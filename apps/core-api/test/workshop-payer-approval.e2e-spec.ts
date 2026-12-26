import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import {
  createEstimateTestApp,
  createOrderWithTask,
  enableEstimateSend,
} from './support/estimate-test-app.js';
import { createRoleBearer } from './helpers/role-session.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';

/** AUT-4588: a leasing company approves instead of the driver and asks for its numbers on the invoice. */
describe('Workshop payer approval (e2e, AUT-4588)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let adminToken: string;
  let salesToken: string;
  let techToken: string;
  let driverId: string;
  let leasingId: string;
  let restoreEstimateSend: () => void;

  const api = () => request(app.getHttpServer());
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const admin = () => bearer(adminToken);

  const customer = async (data: Record<string, unknown>) =>
    (
      await prisma.customer.create({
        data: {
          tenant_id: tenantId,
          email: `pa-${randomUUID()}@example.com`,
          address_street: 'Ringstraße 9',
          address_zip: '8020',
          address_city: 'Graz',
          address_country: 'AT',
          ...data,
        } as never,
      })
    ).id;

  beforeAll(async () => {
    restoreEstimateSend = enableEstimateSend();
    app = await createEstimateTestApp('e2e-payer-approval-archive');

    base = app.get(PrismaService);
    const tenant = await createTestTenant(base, 'aut-4588');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(base, tenantId);
    const auth = app.get(AuthService);
    adminToken = createTestAuthToken(auth, tenant);
    await seedReadySellerAndAccountingProfile(prisma, tenantId);

    const siteId = await resolveTestMainSiteId(base, tenantId);
    salesToken = await createRoleBearer(app, base, tenant, siteId, 'SALES');
    techToken = await createRoleBearer(app, base, tenant, siteId, 'TECH');
    driverId = await customer({
      type: 'PRIVATE',
      first_name: 'Dora',
      last_name: 'Fahrerin',
      email: 'fahrerin@example.com',
      contact_email_ok: true,
    });
    leasingId = await customer({
      type: 'COMPANY',
      company_name: 'Muster Leasing GmbH',
      first_name: '',
      last_name: '',
      requires_order_number: true,
      requires_approval: true,
      contact_email_ok: true,
    });
  });

  afterAll(async () => {
    restoreEstimateSend();
    if (tenantId) {
      await prisma.domainEventConsumerDelivery.deleteMany();
      await cleanupTestTenantGraph(base, tenantId);
    }
    await teardownTestApp(app, base);
  });

  /** An order with one labor line of `net` (20 % VAT). */
  async function orderWithLine(net: number) {
    const { orderId, taskId } = await createOrderWithTask({
      app,
      prisma,
      headers: admin(),
      tenantId,
      customerId: driverId,
    });
    const task = await prisma.workshopTask.findFirstOrThrow({
      where: { id: taskId },
      select: { line_items_version: true },
    });
    await api()
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
      .set(admin())
      .send({
        expectedLineItemsVersion: task.line_items_version,
        items: [
          {
            type: 'LABOR',
            itemNo: 'LAB-1',
            description: 'Arbeit',
            qty: 1,
            unitPrice: net,
          },
        ],
      })
      .expect(200);
    return { orderId, taskId };
  }

  const patchOrder = (orderId: string, body: Record<string, unknown>) =>
    api().patch(`/api/workshop/orders/${orderId}`).set(admin()).send(body);

  const leasedOrder = async (net: number) => {
    const seeded = await orderWithLine(net);
    await patchOrder(seeded.orderId, {
      billToCustomerId: leasingId,
      approverKind: 'PAYER',
    }).expect(200);
    return seeded;
  };

  const record = (orderId: string, token = adminToken) =>
    api()
      .post(`/api/workshop/orders/${orderId}/payer-approval`)
      .set(bearer(token))
      .field('number', 'FR-77')
      .field('limit_amount', '500.00')
      .field('date', new Date().toISOString().slice(0, 10))
      .field('name', 'Herr Leasing');

  async function draftInvoice(orderId: string, taskId: string) {
    await api()
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
      .set(admin())
      .send({ status: 'DONE' })
      .expect(200);
    const draft = await api()
      .post('/api/invoices/drafts')
      .set(admin())
      .send({ workshopOrderId: orderId })
      .expect(201);
    return draft.body.id as string;
  }

  const issue = (
    invoiceId: string,
    token = adminToken,
    body: Record<string, unknown> = {},
  ) =>
    api()
      .patch(`/api/invoices/${invoiceId}/issue`)
      .set(bearer(token))
      .send(body);

  it('addresses the estimate to the leasing company, not to the driver', async () => {
    const { orderId } = await leasedOrder(100);

    const created = await api()
      .post(`/api/workshop/orders/${orderId}/estimates`)
      .set(admin())
      .expect(201);

    const versionId = created.body.versions[0].id as string;
    await api()
      .post(`/api/workshop/estimates/${versionId}/send`)
      .set(admin())
      .send({ notifyCustomerByEmail: true })
      .expect(200);

    const version = await prisma.workshopEstimateVersion.findFirstOrThrow({
      where: { id: versionId },
    });
    expect(version.snapshot).toMatchObject({
      customer: { company_name: 'Muster Leasing GmbH' },
    });
    expect(JSON.stringify(version.snapshot)).not.toContain('Fahrerin');
    const mails = await prisma.notificationOutbox.findMany({
      where: { workshop_order_id: orderId, recipient_kind: 'CUSTOMER' },
    });
    const leasing = await prisma.customer.findFirstOrThrow({
      where: { id: leasingId },
    });
    expect(mails.map((mail) => mail.recipient_email)).toEqual([leasing.email]);
  });

  it('finds the estimate by the leasing company and still by the driver', async () => {
    const { orderId } = await leasedOrder(100);
    const created = await api()
      .post(`/api/workshop/orders/${orderId}/estimates`)
      .set(admin())
      .expect(201);
    const versionId = created.body.versions[0].id as string;

    for (const query of [
      { customerId: leasingId },
      { search: 'Muster Leasing' },
      { customerId: driverId },
      { search: 'Fahrerin' },
    ]) {
      const found = await api()
        .get('/api/workshop/estimates')
        .set(admin())
        .query(query)
        .expect(200);
      expect(found.body.data).toContainEqual(
        expect.objectContaining({
          version_id: versionId,
          customer_id: leasingId,
          customer_name: 'Muster Leasing GmbH',
        }),
      );
    }
  });

  it('sends the pick-up message to the driver, not to the leasing company', async () => {
    const { orderId, taskId } = await leasedOrder(100);

    await api()
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
      .set(admin())
      .send({ status: 'DONE', notifyCustomer: true })
      .expect(200);

    const messages = await prisma.notificationOutbox.findMany({
      where: {
        workshop_order_id: orderId,
        event_type: 'WORKSHOP_ORDER_READY',
      },
    });
    expect(messages.map((message) => message.recipient_email)).toEqual([
      'fahrerin@example.com',
    ]);
  });

  it('shows 120.00 missing for work of 620.00 on an approval of 500.00', async () => {
    const { orderId } = await leasedOrder(516.67);
    await record(orderId).expect(200);

    const order = await api()
      .get(`/api/workshop/orders/${orderId}`)
      .set(admin())
      .expect(200);

    expect(order.body).toMatchObject({
      payer_approval_number: 'FR-77',
      payer_approval_limit_cents: 50000,
      approvalLimitCheck: {
        source: 'PAYER',
        exceeded: true,
        missing_gross: '120.00',
      },
    });
  });

  it('refuses TECH the approval with 403 and takes only a PDF', async () => {
    const { orderId } = await leasedOrder(100);

    await record(orderId, techToken).expect(403);
    await api()
      .get(`/api/workshop/orders/${orderId}/payer-approval/document`)
      .set(bearer(techToken))
      .expect(403);
    const refused = await record(orderId)
      .attach('file', Buffer.from('not a pdf'), 'approval.pdf')
      .expect(415);
    expect(refused.body.code).toBe('WORKSHOP_PAYER_APPROVAL_PDF_ONLY');
    await api()
      .get(`/api/workshop/orders/${orderId}/payer-approval/document`)
      .set(admin())
      .expect(404);

    await record(orderId)
      .attach('file', Buffer.from('%PDF-1.4 approval'), 'approval.pdf')
      .expect(200);
    const file = await api()
      .get(`/api/workshop/orders/${orderId}/payer-approval/document`)
      .set(admin())
      .expect(200);
    expect(file.headers['content-type']).toContain('application/pdf');
  });

  it('stops the invoice until the numbers are there and puts them on it', async () => {
    const { orderId, taskId } = await leasedOrder(100);
    const invoiceId = await draftInvoice(orderId, taskId);

    const refused = await issue(invoiceId).expect(409);
    expect(refused.body).toMatchObject({
      code: 'WORKSHOP_PAYER_REFERENCE_MISSING',
    });

    await record(orderId).expect(200);
    await patchOrder(orderId, { payerOrderNumber: 'PO-4588' }).expect(200);
    await issue(invoiceId).expect(200);

    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { id: invoiceId },
    });
    expect(invoice.snapshot).toMatchObject({
      payer_reference: {
        order_number: 'PO-4588',
        approval_number: 'FR-77',
      },
    });
    await record(orderId).expect(409);
  });

  it('lets only owner and admin issue without the numbers, with a reason', async () => {
    const { orderId, taskId } = await leasedOrder(100);
    const invoiceId = await draftInvoice(orderId, taskId);
    const reason = { payerReferenceOverrideReason: 'Nummer folgt per Fax' };

    await issue(invoiceId, salesToken, reason).expect(403);
    await issue(invoiceId, adminToken, reason).expect(200);

    await expect(
      prisma.auditLog.findFirstOrThrow({
        where: {
          tenant_id: tenantId,
          entity_id: orderId,
          source: 'workshop-payer-reference-override',
        },
      }),
    ).resolves.toMatchObject({
      after: expect.objectContaining({ reason: 'Nummer folgt per Fax' }),
    });
  });

  it('adds no step to the order of a private customer', async () => {
    const { orderId, taskId } = await orderWithLine(100);
    const invoiceId = await draftInvoice(orderId, taskId);

    await issue(invoiceId).expect(200);
  });
});
