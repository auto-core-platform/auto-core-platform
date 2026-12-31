import { randomUUID } from 'node:crypto';
import { RksvMode, TransactionType } from '@prisma/client';
import request from 'supertest';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import { LedgerService } from '../src/inventory/ledger.service.js';
import {
  setupAccountingInvoiceSuite,
  type AccountingInvoiceSuite,
} from './helpers/accounting-invoice-suite.js';
import {
  sendWhileIntakeHoldsSettings,
  sendWhileIssueHoldsSite,
} from './helpers/lock-order.js';
import { runInTestSession } from './helpers/role-session.js';
import {
  createPickBin,
  createStockedPart,
} from './helpers/sales-pick-fixtures.js';
import { seedInvoiceReadyCustomer } from './invoice-snapshot-v2-test-utils.js';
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

  // AUT-4530: the handover takes the same locks in the same order.
  describe('handover with a delivery note', () => {
    beforeAll(async () => {
      await suite.prisma.tenant.update({
        where: { id: suite.tenant.tenantId },
        data: { counter_collective_billing_enabled: true },
        select: { id: true },
      });
    });

    /** A confirmed order over 2 of 5 stocked parts, for a customer with the monthly collective invoice. */
    const handoverOrder = async () => {
      const { tenantPrisma, tenant, siteId } = suite;
      const customer = await seedInvoiceReadyCustomer(
        tenantPrisma,
        tenant.tenantId,
      );
      await tenantPrisma.customer.update({
        where: { id: customer.id },
        data: { counter_collective_billing: true },
        select: { id: true },
      });
      const binId = await createPickBin(
        tenantPrisma,
        tenant.tenantId,
        siteId,
        `LO-${randomUUID().slice(0, 8)}`,
      );
      const partId = await createStockedPart({
        tenantPrisma,
        tenantId: tenant.tenantId,
        ledger: suite.app.get(LedgerService),
        inSession: (fn) => runInTestSession(tenant, siteId, fn),
        binId,
        skuPrefix: 'LOCK',
      });
      const order = await post(
        '/api/sales-orders',
        {
          customer_id: customer.id,
          items: [
            {
              catalog_item_id: partId,
              description: 'Filter',
              quantity: 2,
              unit_price: 10,
              tax_rate: 20,
            },
          ],
        },
        suite.authToken,
      ).expect(201);
      const orderId = order.body.id as string;
      await request(suite.app.getHttpServer())
        .patch(`/api/sales-orders/${orderId}`)
        .set('Authorization', `Bearer ${suite.authToken}`)
        .send({ status: 'CONFIRMED' })
        .expect(200);
      return { orderId, partId, binId };
    };

    const handOver = (orderId: string) =>
      post(`/api/sales-orders/${orderId}/hand-over`, {}, suite.authToken).set(
        'Idempotency-Key',
        randomUUID(),
      );

    const saleBookings = (partId: string) =>
      suite.tenantPrisma.inventoryTransaction.count({
        where: { item_id: partId, type: TransactionType.SALE_ISSUE },
      });

    it.each([
      ['an invoice issue', sendWhileIssueHoldsSite],
      ['an order intake', sendWhileIntakeHoldsSettings],
    ])(
      'books once when it met %s at the same site',
      async (_name, sendWhile) => {
        const { orderId, partId } = await handoverOrder();

        const response = await sendWhile(scope(), () => handOver(orderId));

        expect(response.status).toBe(201);
        expect(await saleBookings(partId)).toBe(1);
      },
      30_000,
    );

    // AUT-4534: the return takes them too, with the delivery after the order.
    it.each([
      ['an invoice issue', sendWhileIssueHoldsSite],
      ['an order intake', sendWhileIntakeHoldsSettings],
    ])(
      'takes goods back once when the return met %s at the same site',
      async (_name, sendWhile) => {
        const { orderId, partId, binId } = await handoverOrder();
        await handOver(orderId).expect(201);
        const line =
          await suite.tenantPrisma.salesDeliveryLine.findFirstOrThrow({
            where: { delivery: { sales_order_id: orderId } },
            select: { id: true },
          });

        const response = await sendWhile(scope(), () =>
          post(
            `/api/sales-orders/${orderId}/delivery/returns`,
            {
              delivery_line_id: line.id,
              quantity: 1,
              reason: 'Wrong part',
              location_id: binId,
            },
            suite.authToken,
          ).set('Idempotency-Key', randomUUID()),
        );

        expect(response.status).toBe(201);
        expect(
          await suite.tenantPrisma.inventoryTransaction.count({
            where: {
              item_id: partId,
              type: TransactionType.SALE_ISSUE,
              quantity: { gt: 0 },
            },
          }),
        ).toBe(1);
      },
      30_000,
    );

    it('books handover and transfer payment once each when both run at once', async () => {
      const { orderId, partId } = await handoverOrder();
      const invoice = await suite.createInvoice();

      const [handedOver, paid] = await Promise.all([
        handOver(orderId),
        transfer(invoice.id),
      ]);

      expect([handedOver.status, paid.status]).toEqual([201, 201]);
      expect(await saleBookings(partId)).toBe(1);
      expect(await paymentsOf(invoice.id)).toHaveLength(1);
    }, 30_000);
  });
});
