import { randomUUID } from 'node:crypto';
import { RksvMode } from '@prisma/client';
import request from 'supertest';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import {
  setupAccountingInvoiceSuite,
  type AccountingInvoiceSuite,
} from './helpers/accounting-invoice-suite.js';
import {
  sendWhileIntakeHoldsSettings,
  sendWhileIssueHoldsSite,
} from './helpers/lock-order.js';
import { teardownTestApp } from './test-lifecycle.js';

// ADR-0023 lock order: legal entity, site, finance settings, source, invoice.
describe('Payments and invoice issue share one lock order (e2e)', () => {
  let suite: AccountingInvoiceSuite;

  beforeAll(async () => {
    suite = await setupAccountingInvoiceSuite('payment-lock-order');
  });

  afterAll(async () => {
    await teardownTestApp(suite.app);
  });

  const scope = () => ({ ...suite, tenantId: suite.tenant.tenantId });

  const post = (path: string, body: object, token = suite.accountingToken) =>
    request(suite.app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const transfer = (invoiceId: string) =>
    post(`/api/invoices/${invoiceId}/transfer-payments`, {
      idempotencyKey: randomUUID(),
      bookingDate: viennaToday(),
      amount: '10.00',
      reference: 'Lock order',
    });

  const paymentsOf = (invoiceId: string) =>
    suite.tenantPrisma.payment.findMany({
      where: { tenant_id: suite.tenant.tenantId, invoice_id: invoiceId },
      select: { id: true, status: true },
    });

  it('books a transfer that met an invoice issue at the same site', async () => {
    const invoice = await suite.createInvoice();

    const response = await sendWhileIssueHoldsSite(scope(), () =>
      transfer(invoice.id),
    );

    expect(response.status).toBe(201);
    expect(await paymentsOf(invoice.id)).toHaveLength(1);
  }, 30_000);

  it('reverses a transfer that met an invoice issue at the same site', async () => {
    const invoice = await suite.createInvoice();
    await transfer(invoice.id).expect(201);
    const [payment] = await paymentsOf(invoice.id);

    const response = await sendWhileIssueHoldsSite(scope(), () =>
      post(
        `/api/invoices/${invoice.id}/transfer-payments/${payment.id}/reverse`,
        { reason: 'Falscher Betrag' },
      ),
    );

    expect(response.status).toBe(201);
    expect(await paymentsOf(invoice.id)).toEqual([
      { id: payment.id, status: 'REVERSED' },
    ]);
  }, 30_000);

  it('books a customer transfer over an invoice that met an invoice issue', async () => {
    const invoice = await suite.createInvoice();

    const response = await sendWhileIssueHoldsSite(scope(), () =>
      post(`/api/customers/${suite.customerId}/transfer-payments`, {
        idempotencyKey: randomUUID(),
        bookingDate: viennaToday(),
        amount: '10.00',
        reference: 'Sammelzahlung',
        allocations: [{ invoiceId: invoice.id, amount: '10.00' }],
      }),
    );

    expect(response.status).toBe(201);
    expect(await paymentsOf(invoice.id)).toHaveLength(1);
  }, 30_000);

  it('issues an invoice that met an order intake at the same site', async () => {
    const draft = await suite.createInvoice(false);

    const response = await sendWhileIntakeHoldsSettings(scope(), () =>
      request(suite.app.getHttpServer())
        .patch(`/api/invoices/${draft.id}/issue`)
        .set('Authorization', `Bearer ${suite.authToken}`),
    );

    expect(response.status).toBe(200);
    expect(response.body.invoice_number).toEqual(expect.any(String));
  }, 30_000);

  it('settles in the external cash register while an invoice is issued', async () => {
    const invoice = await suite.createInvoice();
    await suite.tenantPrisma.legalEntity.updateMany({
      where: { tenant_id: suite.tenant.tenantId },
      data: { rksv_mode: RksvMode.REQUIRED_EXTERNAL_KASSE },
    });

    const response = await sendWhileIssueHoldsSite(scope(), () =>
      post(
        `/api/invoices/${invoice.id}/settlement`,
        {
          idempotencyKey: randomUUID(),
          method: 'CASH',
          externalReceiptNumber: `KB-${invoice.id}`.slice(0, 40),
          externalReceiptDate: viennaToday(),
        },
        suite.authToken,
      ),
    );

    expect(response.status).toBe(201);
    expect(await paymentsOf(invoice.id)).toHaveLength(1);
  }, 30_000);
});
