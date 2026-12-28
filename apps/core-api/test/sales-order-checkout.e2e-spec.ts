import { RksvMode } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import {
  setupAccountingInvoiceSuite,
  type AccountingInvoiceSuite,
} from './helpers/accounting-invoice-suite.js';
import { teardownTestApp } from './test-lifecycle.js';

/** AUT-4731: "Kassieren" on a sales order — the preview and the repeated steps behind the dialog. */
describe('Sales order checkout (e2e)', () => {
  let suite: AccountingInvoiceSuite;

  beforeAll(async () => {
    suite = await setupAccountingInvoiceSuite('aut4731');
    await suite.tenantPrisma.legalEntity.updateMany({
      where: { tenant_id: suite.tenant.tenantId },
      data: { rksv_mode: RksvMode.REQUIRED_EXTERNAL_KASSE },
    });
  });

  afterAll(async () => {
    await teardownTestApp(suite.app);
  });

  const api = () => request(suite.app.getHttpServer());
  const post = (path: string, body: object = {}, token = suite.authToken) =>
    api()
      .post(`/api${path}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  const preview = (orderId: string, token = suite.authToken) =>
    api()
      .get(`/api/sales-orders/${orderId}/checkout`)
      .set('Authorization', `Bearer ${token}`);
  const finalize = (invoiceId: string) =>
    api()
      .put(`/api/sales/invoices/${invoiceId}/finalize`)
      .set('Authorization', `Bearer ${suite.authToken}`);

  async function createOrder() {
    const order = await post('/sales-orders', {
      customer_id: suite.customerId,
      items: [
        {
          description: 'Fitting',
          is_labor: true,
          quantity: 1,
          unit_price: 100,
          tax_rate: 20,
        },
      ],
    }).expect(201);
    return order.body.id as string;
  }

  const invoicesOf = (orderId: string) =>
    suite.tenantPrisma.invoice.findMany({
      where: { tenant_id: suite.tenant.tenantId, sales_order_id: orderId },
    });

  it('WHEN every step is sent twice THEN there is one invoice and one payment', async () => {
    const orderId = await createOrder();
    const before = await preview(orderId).expect(200);
    expect(before.body).toMatchObject({
      gross: '120.00',
      downPayments: '0.00',
      amountToPay: '120.00',
      paymentWay: 'EXTERNAL_KASSE',
      blocker: null,
      invoice: null,
    });
    expect(await invoicesOf(orderId)).toHaveLength(0);

    const draft = await post(`/sales-orders/${orderId}/create-invoice`).expect(
      201,
    );
    const again = await post(`/sales-orders/${orderId}/create-invoice`).expect(
      400,
    );
    expect(again.body.code).toBe('SALES_ORDER_HAS_INVOICE');
    // The dialog continues with this id instead of making a second invoice.
    expect(JSON.stringify(again.body)).toContain(draft.body.id);
    await finalize(draft.body.id).expect(200);

    const open = await preview(orderId).expect(200);
    expect(open.body).toMatchObject({
      amountToPay: '120.00',
      invoice: { id: draft.body.id, status: 'FINALIZED' },
    });

    const payment = {
      idempotencyKey: randomUUID(),
      method: 'CASH',
      amount: '120.00',
      externalReceiptNumber: 'K-1',
      externalReceiptDate: viennaToday(),
    };
    const settle = () =>
      post(`/invoices/${draft.body.id}/settlement`, payment).expect(201);
    await settle();
    await settle();

    expect(await invoicesOf(orderId)).toHaveLength(1);
    expect(
      await suite.tenantPrisma.payment.count({
        where: {
          tenant_id: suite.tenant.tenantId,
          invoice_id: draft.body.id,
        },
      }),
    ).toBe(1);
    const paid = await preview(orderId).expect(200);
    expect(paid.body).toMatchObject({ gross: '120.00', amountToPay: '0.00' });
  });

  it('WHEN a down payment was taken THEN only the rest is to pay, before and after issuing', async () => {
    const orderId = await createOrder();
    const asked = await post('/down-payments', {
      salesOrderId: orderId,
      amount: 50,
    }).expect(201);
    const unpaid = await preview(orderId).expect(200);
    expect(unpaid.body.blocker).toBe('DOWN_PAYMENT_UNPAID');

    await post(`/invoices/${asked.body.invoiceId}/transfer-payments`, {
      idempotencyKey: randomUUID(),
      bookingDate: viennaToday(),
      amount: '50.00',
      reference: 'Anzahlung',
    }).expect(201);
    const expected = {
      gross: '120.00',
      downPayments: '50.00',
      amountToPay: '70.00',
      blocker: null,
    };
    const paid = await preview(orderId).expect(200);
    expect(paid.body).toMatchObject(expected);

    const draft = await post(`/sales-orders/${orderId}/create-invoice`).expect(
      201,
    );
    await finalize(draft.body.id).expect(200);
    const issued = await preview(orderId).expect(200);
    expect(issued.body).toMatchObject(expected);
  });

  it('WHEN a role may not invoice THEN the preview is refused with 403', async () => {
    const orderId = await createOrder();
    await preview(orderId, suite.accountingToken).expect(403);
  });

  it('WHEN the order does not exist THEN the preview is 404', async () => {
    await preview(randomUUID()).expect(404);
  });
});
