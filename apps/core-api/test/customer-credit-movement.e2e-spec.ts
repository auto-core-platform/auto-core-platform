import {
  InvoiceStatus,
  PaymentMethod,
  PaymentStatus,
  TenantMemberRole,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import {
  setupAccountingInvoiceSuite,
  type AccountingInvoiceSuite,
} from './helpers/accounting-invoice-suite.js';
import { seedTenantLockDate } from './fiscal-lock-test-utils.js';
import { sendWhileIssueHoldsSite } from './helpers/lock-order.js';
import { createRoleBearer } from './helpers/role-session.js';
import { teardownTestApp } from './test-lifecycle.js';

// AUT-2945: payout and offset of customer credit after a credit note / overpayment.
describe('Customer credit payout and offset (e2e)', () => {
  let suite: AccountingInvoiceSuite;

  beforeAll(async () => {
    suite = await setupAccountingInvoiceSuite('aut2945');
  });

  afterAll(async () => {
    await teardownTestApp(suite.app);
  });

  const today = () => viennaToday();

  const CREDIT = 40;

  /** Issued invoice that the customer paid CREDIT beyond its gross: customer credit of 40,00. */
  async function overpaidInvoice() {
    const invoice = await suite.createInvoice();
    const row = await suite.tenantPrisma.invoice.findFirstOrThrow({
      where: { id: invoice.id },
    });
    await suite.tenantPrisma.payment.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        invoice_id: invoice.id,
        site_id: suite.siteId,
        legal_entity_id: row.legal_entity_id!,
        status: PaymentStatus.SETTLED,
        method: PaymentMethod.CASH,
        amount: (Number(invoice.total_gross) + CREDIT).toFixed(2),
        currency: 'EUR',
        idempotency_key: `credit:${randomUUID()}`,
        request_hash: 'credit-seed',
      },
    });
    await suite.tenantPrisma.invoice.update({
      where: { id: invoice.id },
      data: { status: InvoiceStatus.PAID },
    });
    return invoice;
  }

  const post = (
    path: string,
    body: Record<string, unknown>,
    token = suite.accountingToken,
  ) =>
    request(suite.app.getHttpServer())
      .post(`/api/invoices/${path}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const payout = (
    id: string,
    body: Record<string, unknown> = {},
    token = suite.accountingToken,
  ) =>
    post(
      `${id}/credit-payouts`,
      {
        idempotencyKey: randomUUID(),
        bookingDate: today(),
        amount: '40.00',
        reference: 'Rueckzahlung',
        payoutWay: 'BANK_TRANSFER',
        // The credit was paid in cash, so a transfer back needs a reason (AUT-4490).
        reason: 'Wunsch des Kunden',
        ...body,
      },
      token,
    );

  const offset = (
    id: string,
    targetInvoiceId: string,
    body: Record<string, unknown> = {},
    token = suite.accountingToken,
  ) =>
    post(
      `${id}/credit-offsets`,
      {
        idempotencyKey: randomUUID(),
        bookingDate: today(),
        amount: '40.00',
        targetInvoiceId,
        ...body,
      },
      token,
    );

  async function settlement(invoiceId: string) {
    const res = await request(suite.app.getHttpServer())
      .get(`/api/invoices/${invoiceId}/settlement`)
      .set('Authorization', `Bearer ${suite.accountingToken}`)
      .expect(200);
    return res.body as {
      outstanding: string;
      invoiceCredit: string;
      invoiceStatus: string;
      bankPayments?: Array<{
        id: string;
        method: string;
        status: string;
        amount: string;
      }>;
    };
  }

  type ReceivableRow = {
    invoiceNumber: string;
    outstanding: string;
    customerCredit: string;
  };

  const receivables = (path: string, query: Record<string, unknown> = {}) =>
    request(suite.app.getHttpServer())
      .get(`/api/finance/receivables${path}`)
      .query({ customerId: suite.customerId, ...query })
      .set('Authorization', `Bearer ${suite.authToken}`)
      .expect(200);

  async function invoiceNumber(invoiceId: string) {
    const row = await suite.tenantPrisma.invoice.findFirstOrThrow({
      where: { id: invoiceId },
      select: { invoice_number: true },
    });
    return row.invoice_number!;
  }

  /** Receivables list, CSV and customer summary (customer file) as the accountant sees them. */
  async function receivablesView(sourceId: string, targetId?: string) {
    const [sourceNo, targetNo] = await Promise.all([
      invoiceNumber(sourceId),
      targetId ? invoiceNumber(targetId) : Promise.resolve(null),
    ]);
    const summary = await receivables('/summary');
    const credit = await receivables('', { limit: 100, creditOnly: true });
    const open = await receivables('', { limit: 100 });
    const creditCsv = await receivables('/export.csv', { creditOnly: true });
    const openCsv = await receivables('/export.csv');
    const find = (
      res: { body: { data: ReceivableRow[] } },
      no: string | null,
    ) => res.body.data.find((row) => row.invoiceNumber === no);
    const csvLine = (res: { text: string }, no: string | null) =>
      res.text.split('\r\n').find((line) => no !== null && line.includes(no));
    return {
      customerCredit: Number(summary.body.customerCredit),
      sourceCredit: find(credit, sourceNo)?.customerCredit ?? null,
      sourceCsvCredit: csvLine(creditCsv, sourceNo)?.split(';').at(-1) ?? null,
      targetOutstanding: find(open, targetNo)?.outstanding ?? null,
      targetCsvLine: csvLine(openCsv, targetNo) ?? null,
    };
  }

  const csvAmount = (value: string) =>
    Number(value).toFixed(2).replace('.', ',');

  it('WHEN part of the credit is paid out THEN the credit drops by that amount and a rest stays', async () => {
    const invoice = await overpaidInvoice();
    expect((await settlement(invoice.id)).invoiceCredit).toBe('40.00');
    const before = await receivablesView(invoice.id);
    expect(before.sourceCredit).toBe('40.00');

    await payout(invoice.id, { amount: '15.00' }).expect(201);
    const after = await settlement(invoice.id);
    expect(after.invoiceCredit).toBe('25.00');
    // Offene Posten, CSV and customer file show the rest.
    const view = await receivablesView(invoice.id);
    expect(view.sourceCredit).toBe('25.00');
    expect(view.sourceCsvCredit).toBe('25,00');
    expect(view.customerCredit).toBeCloseTo(before.customerCredit - 15, 2);
    expect(after.bankPayments).toEqual([
      expect.objectContaining({ method: 'CASH', status: 'SETTLED' }),
      expect.objectContaining({
        method: 'CREDIT_REFUND',
        amount: '-15.00',
        status: 'SETTLED',
      }),
    ]);
  });

  it('WHEN the full credit is paid out and paid out again THEN the second booking is refused (never below zero)', async () => {
    const invoice = await overpaidInvoice();
    await payout(invoice.id).expect(201);
    expect((await settlement(invoice.id)).invoiceCredit).toBe('0.00');

    const again = await payout(invoice.id, { amount: '0.01' }).expect(409);
    expect(again.body.code).toBe('CREDIT_NOT_AVAILABLE');
    await payout(invoice.id, { amount: '0.00' }).expect(400);
  });

  it('WHEN two payouts of the full credit run at the same time THEN exactly one is booked', async () => {
    const invoice = await overpaidInvoice();
    const results = await Promise.all([payout(invoice.id), payout(invoice.id)]);

    expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
    expect((await settlement(invoice.id)).invoiceCredit).toBe('0.00');
    expect(
      await suite.tenantPrisma.payment.count({
        where: { invoice_id: invoice.id, method: PaymentMethod.CREDIT_REFUND },
      }),
    ).toBe(1);
  });

  it.each(['payout', 'offset', 'reversal'] as const)(
    'WHEN an invoice is issued at the same site THEN the %s waits for it and is booked',
    async (kind) => {
      const source = await overpaidInvoice();
      const target = await suite.createInvoice();
      let send = () =>
        kind === 'payout' ? payout(source.id) : offset(source.id, target.id);
      if (kind === 'reversal') {
        await offset(source.id, target.id).expect(201);
        const out = await suite.tenantPrisma.payment.findFirstOrThrow({
          where: { invoice_id: source.id, method: PaymentMethod.CREDIT_OFFSET },
        });
        send = () =>
          post(`${source.id}/credit-movements/${out.id}/reverse`, {
            reason: 'Irrtum',
          });
      }

      const response = await sendWhileIssueHoldsSite(
        {
          prisma: suite.prisma,
          tenantPrisma: suite.tenantPrisma,
          tenantId: suite.tenant.tenantId,
          siteId: suite.siteId,
        },
        send,
      );

      expect(response.status).toBe(201);
      expect((await settlement(source.id)).invoiceCredit).toBe(
        kind === 'reversal' ? '40.00' : '0.00',
      );
    },
    30_000,
  );

  it('WHEN the credit is offset against an open invoice THEN credit and open amount drop by the same amount, and a reversal restores both', async () => {
    const source = await overpaidInvoice();
    const target = await suite.createInvoice();
    const targetBefore = Number((await settlement(target.id)).outstanding);
    const before = await receivablesView(source.id, target.id);
    expect(before.sourceCredit).toBe('40.00');
    expect(before.targetOutstanding).toBe(targetBefore.toFixed(2));

    const candidates = await request(suite.app.getHttpServer())
      .get(`/api/invoices/${source.id}/credit-offset-candidates`)
      .set('Authorization', `Bearer ${suite.accountingToken}`)
      .expect(200);
    expect(candidates.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          invoiceId: target.id,
          suggestedAmount: '40.00',
        }),
      ]),
    );

    const done = await offset(source.id, target.id).expect(201);
    expect(done.body.invoiceCredit).toBe('0.00');
    expect(Number((await settlement(target.id)).outstanding)).toBeCloseTo(
      targetBefore - CREDIT,
      2,
    );
    const offsetView = await receivablesView(source.id, target.id);
    expect(offsetView.sourceCredit).toBeNull();
    expect(offsetView.sourceCsvCredit).toBeNull();
    expect(Number(offsetView.targetOutstanding)).toBeCloseTo(
      targetBefore - CREDIT,
      2,
    );
    expect(offsetView.targetCsvLine).toContain(
      csvAmount(String(targetBefore - CREDIT)),
    );
    expect(offsetView.customerCredit).toBeCloseTo(
      before.customerCredit - CREDIT,
      2,
    );

    const out = (
      done.body.bankPayments as Array<{ id: string; method: string }>
    ).find((row) => row.method === 'CREDIT_OFFSET')!;
    await post(`${source.id}/credit-movements/${out.id}/reverse`, {
      reason: 'Irrtum',
    }).expect(201);
    expect((await settlement(source.id)).invoiceCredit).toBe('40.00');
    expect(Number((await settlement(target.id)).outstanding)).toBeCloseTo(
      targetBefore,
      2,
    );
    const restored = await receivablesView(source.id, target.id);
    expect(restored.sourceCredit).toBe('40.00');
    expect(restored.sourceCsvCredit).toBe('40,00');
    expect(restored.targetOutstanding).toBe(targetBefore.toFixed(2));
    expect(restored.customerCredit).toBeCloseTo(before.customerCredit, 2);
  });

  it('WHEN the target belongs to another customer THEN the offset is refused', async () => {
    const source = await overpaidInvoice();
    const other = await suite.tenantPrisma.customer.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        first_name: 'Erika',
        last_name: 'Musterfrau',
        email: 'erika-aut2945@example.com',
        address_street: 'Kundenstraße 3',
        address_zip: '1020',
        address_city: 'Wien',
        address_country: 'AT',
        type: 'PRIVATE',
      },
    });
    const otherInvoice = await suite.createInvoice();
    await suite.tenantPrisma.invoice.update({
      where: { id: otherInvoice.id },
      data: { customer_id: other.id },
    });

    const res = await offset(source.id, otherInvoice.id).expect(409);
    expect(res.body.code).toBe('CREDIT_OFFSET_TARGET_INVALID');
  });

  it('WHEN the booking date is in a locked period THEN payout is refused', async () => {
    const invoice = await overpaidInvoice();
    await seedTenantLockDate(
      suite.tenantPrisma,
      suite.tenant.tenantId,
      new Date(`${today()}T00:00:00Z`),
    );
    try {
      await payout(invoice.id).expect(422);
    } finally {
      await seedTenantLockDate(suite.tenantPrisma, suite.tenant.tenantId, null);
    }
  });

  it.each([TenantMemberRole.SALES, TenantMemberRole.TECH])(
    'WHEN %s books or reverses credit THEN the API returns 403',
    async (role) => {
      const source = await overpaidInvoice();
      const target = await suite.createInvoice();
      const token = await createRoleBearer(
        suite.app,
        suite.prisma,
        suite.tenant,
        suite.siteId,
        role,
      );

      await payout(source.id, {}, token).expect(403);
      await offset(source.id, target.id, {}, token).expect(403);
      await post(
        `${source.id}/credit-movements/${randomUUID()}/reverse`,
        { reason: 'x' },
        token,
      ).expect(403);
      await request(suite.app.getHttpServer())
        .get(`/api/invoices/${source.id}/credit-offset-candidates`)
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
      expect(
        await suite.tenantPrisma.payment.count({
          where: { invoice_id: source.id, method: PaymentMethod.CREDIT_REFUND },
        }),
      ).toBe(0);
    },
  );
});
