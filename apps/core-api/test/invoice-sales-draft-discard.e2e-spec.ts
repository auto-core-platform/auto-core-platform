import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createSalesInvoiceSuite,
  disposeSalesInvoiceSuite,
} from './helpers/sales-invoice-suite.js';
import { createMemberBearer, createTestTenant } from './tenant-test-utils.js';

/** AUT-3316: a sales order draft can be discarded; the order is free again. */
describe('Sales invoice draft discard (e2e, AUT-3316)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let authToken: string;
  let customerId: string;
  let catalogItemId: string;

  beforeAll(async () => {
    ({
      app,
      basePrisma,
      prisma,
      tenantId,
      authToken,
      customerId,
      catalogItemId,
    } = await createSalesInvoiceSuite());
  });

  afterAll(async () => {
    await disposeSalesInvoiceSuite({ app, basePrisma, prisma, tenantId });
  });

  const api = () => request(app.getHttpServer());
  const auth = (req: request.Test, bearer = `Bearer ${authToken}`) =>
    req.set('Authorization', bearer);

  async function createDraft() {
    const order = await auth(api().post('/api/sales-orders'))
      .send({
        customer_id: customerId,
        items: [
          {
            catalog_item_id: catalogItemId,
            description: 'Discard item',
            quantity: 1,
            unit_price: 100,
            tax_rate: 20,
          },
        ],
      })
      .expect(201);
    const orderId = order.body.id as string;
    const draft = await auth(
      api().post(`/api/sales-orders/${orderId}/create-invoice`),
    ).expect(201);
    return { orderId, invoiceId: draft.body.id as string };
  }

  const orderStatus = async (orderId: string) =>
    (await prisma.salesOrder.findFirstOrThrow({ where: { id: orderId } }))
      .status;

  it('WHEN a sales draft is discarded THEN the order can be edited and invoiced again', async () => {
    const { orderId, invoiceId } = await createDraft();

    await auth(api().delete(`/api/invoices/${invoiceId}`)).expect(200);

    expect(await prisma.invoice.count({ where: { id: invoiceId } })).toBe(0);
    expect(await orderStatus(orderId)).toBe('DRAFT');
    await auth(api().patch(`/api/sales-orders/${orderId}`))
      .send({
        items: [
          {
            catalog_item_id: catalogItemId,
            description: 'Changed item',
            quantity: 2,
            unit_price: 100,
            tax_rate: 20,
          },
        ],
      })
      .expect(200);
    const again = await auth(
      api().post(`/api/sales-orders/${orderId}/create-invoice`),
    ).expect(201);
    expect(again.body.id).not.toBe(invoiceId);
  });

  it('WHEN the draft of a new order is discarded THEN the order can be deleted', async () => {
    const { orderId, invoiceId } = await createDraft();

    await auth(api().delete(`/api/invoices/${invoiceId}`)).expect(200);
    await auth(api().delete(`/api/sales-orders/${orderId}`)).expect(200);

    expect(await prisma.salesOrder.count({ where: { id: orderId } })).toBe(0);
  });

  it('keeps the status of an order whose work had started', async () => {
    const { orderId, invoiceId } = await createDraft();
    await auth(api().patch(`/api/sales-orders/${orderId}`))
      .send({ status: 'IN_PROGRESS' })
      .expect(200);

    await auth(api().delete(`/api/invoices/${invoiceId}`)).expect(200);

    expect(await orderStatus(orderId)).toBe('IN_PROGRESS');
  });

  it('WHEN the invoice is issued THEN it can never be deleted', async () => {
    const { orderId, invoiceId } = await createDraft();
    await auth(api().put(`/api/sales/invoices/${invoiceId}/finalize`))
      .send({})
      .expect(200);

    const refused = await auth(
      api().delete(`/api/invoices/${invoiceId}`),
    ).expect(409);

    expect(refused.body.code).toBe('INVOICE_NOT_DRAFT');
    expect(await prisma.invoice.count({ where: { id: invoiceId } })).toBe(1);
    expect(await orderStatus(orderId)).toBe('INVOICED');
  });

  it('refuses a read role with 403 and keeps the draft', async () => {
    const { invoiceId } = await createDraft();
    const accounting = await createMemberBearer(
      prisma,
      app.get(AuthService),
      {
        tenantId,
        firebaseUid: 'unused',
        email: 'unused@example.com',
        role: 'ACCOUNTING',
      },
      'ACCOUNTING',
    );

    await auth(api().delete(`/api/invoices/${invoiceId}`), accounting).expect(
      403,
    );

    expect(await prisma.invoice.count({ where: { id: invoiceId } })).toBe(1);
  });

  it('returns 404 to another tenant and keeps the draft', async () => {
    const { orderId, invoiceId } = await createDraft();
    const other = await createTestTenant(basePrisma);
    const otherOwner = await createMemberBearer(
      prisma,
      app.get(AuthService),
      other,
      'ADMIN',
    );

    await auth(api().delete(`/api/invoices/${invoiceId}`), otherOwner).expect(
      404,
    );

    expect(await prisma.invoice.count({ where: { id: invoiceId } })).toBe(1);
    expect(await orderStatus(orderId)).toBe('CONFIRMED');
  });
});
