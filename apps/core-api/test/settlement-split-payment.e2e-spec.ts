import { RksvMode } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import { FiskalySignAtFixtureProvider } from '../src/settlement/fiskaly-sign-at-fixture.provider.js';
import {
  setupAccountingInvoiceSuite,
  type AccountingInvoiceSuite,
} from './helpers/accounting-invoice-suite.js';
import { teardownTestApp } from './test-lifecycle.js';

type Settlement = {
  invoiceStatus: string;
  outstanding: string;
  bankPayments?: Array<{
    method: string;
    status: string;
    amount: string;
    reference: string | null;
  }>;
};

/** AUT-3318: several payments per invoice (factory invoices are € 120,00 gross). */
describe('Split payment (e2e)', () => {
  let suite: AccountingInvoiceSuite;

  beforeAll(async () => {
    suite = await setupAccountingInvoiceSuite('aut3318');
    await setRksvMode(RksvMode.REQUIRED_EXTERNAL_KASSE);
  });

  afterAll(async () => {
    await teardownTestApp(suite.app);
  });

  async function setRksvMode(mode: RksvMode) {
    await suite.tenantPrisma.legalEntity.updateMany({
      where: { tenant_id: suite.tenant.tenantId },
      data: { rksv_mode: mode },
    });
  }

  function post(path: string, body: object, token = suite.authToken) {
    return request(suite.app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  }

  const settle = (invoiceId: string, body: object, token?: string) =>
    post(
      `/api/invoices/${invoiceId}/settlement`,
      { idempotencyKey: randomUUID(), method: 'CASH', ...body },
      token,
    );

  const external = (amount: string, receiptNumber: string) => ({
    amount,
    externalReceiptNumber: receiptNumber,
    externalReceiptDate: viennaToday(),
  });

  const dayFromToday = (days: number) => {
    const day = new Date(`${viennaToday()}T00:00:00.000Z`);
    day.setUTCDate(day.getUTCDate() + days);
    return day.toISOString().slice(0, 10);
  };

  const transfer = (invoiceId: string, amount: string) =>
    post(`/api/invoices/${invoiceId}/transfer-payments`, {
      idempotencyKey: randomUUID(),
      bookingDate: viennaToday(),
      amount,
      reference: 'Anzahlung',
    });

  async function read(invoiceId: string) {
    const res = await request(suite.app.getHttpServer())
      .get(`/api/invoices/${invoiceId}/settlement`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .expect(200);
    return res.body as Settlement;
  }

  const paymentsOf = (invoiceId: string) =>
    suite.tenantPrisma.payment.findMany({
      where: { tenant_id: suite.tenant.tenantId, invoice_id: invoiceId },
      orderBy: { createdAt: 'asc' },
    });

  const sumOf = async (invoiceId: string) =>
    (await paymentsOf(invoiceId))
      .reduce((sum, payment) => sum + Number(payment.amount), 0)
      .toFixed(2);

  it('WHEN part is paid by transfer and the rest in cash THEN the invoice is PAID', async () => {
    const invoice = await suite.createInvoice();
    await transfer(invoice.id, '50.00').expect(201);

    const res = await settle(invoice.id, external('70.00', 'K-100')).expect(
      201,
    );

    expect(res.body.invoiceStatus).toBe('PAID');
    const state = await read(invoice.id);
    expect(state.outstanding).toBe('0.00');
    expect(state.bankPayments).toEqual([
      expect.objectContaining({ method: 'BANK_TRANSFER', amount: '50.00' }),
      expect.objectContaining({
        method: 'CASH',
        amount: '70.00',
        reference: 'K-100',
      }),
    ]);
  });

  it('WHEN cash and card are mixed THEN each payment keeps its own receipt number', async () => {
    const invoice = await suite.createInvoice();

    const first = await settle(invoice.id, external('20.00', 'K-201')).expect(
      201,
    );
    expect(first.body.invoiceStatus).toBe('ISSUED');
    expect((await read(invoice.id)).outstanding).toBe('100.00');
    const second = await settle(invoice.id, {
      ...external('100.00', 'K-202'),
      method: 'CARD',
    }).expect(201);

    expect(second.body.invoiceStatus).toBe('PAID');
    expect((await read(invoice.id)).bankPayments).toEqual([
      expect.objectContaining({ method: 'CASH', reference: 'K-201' }),
      expect.objectContaining({ method: 'CARD', reference: 'K-202' }),
    ]);
  });

  it('WHEN more than the open amount or zero is sent THEN it is refused with a code and nothing is written', async () => {
    const invoice = await suite.createInvoice();
    await settle(invoice.id, external('20.00', 'K-301')).expect(201);

    const over = await settle(invoice.id, external('100.01', 'K-302')).expect(
      422,
    );
    const zero = await settle(invoice.id, external('0.00', 'K-303')).expect(
      422,
    );

    expect(over.body.code).toBe('SETTLEMENT_AMOUNT_EXCEEDS_OUTSTANDING');
    expect(zero.body.code).toBe('SETTLEMENT_AMOUNT_INVALID');
    expect(await paymentsOf(invoice.id)).toHaveLength(1);
  });

  it('WHEN two cash requests together exceed the open amount THEN only one is booked', async () => {
    const invoice = await suite.createInvoice();

    const results = await Promise.all([
      settle(invoice.id, external('80.00', 'K-401')),
      settle(invoice.id, external('80.00', 'K-402')),
    ]);

    expect(results.filter((res) => res.status === 201)).toHaveLength(1);
    expect(await sumOf(invoice.id)).toBe('80.00');
  });

  it('WHEN a transfer and cash race for the open amount THEN the total never exceeds it', async () => {
    const invoice = await suite.createInvoice();

    const results = await Promise.all([
      transfer(invoice.id, '80.00'),
      settle(invoice.id, external('80.00', 'K-501')),
    ]);

    expect(results.filter((res) => res.status === 201)).toHaveLength(1);
    expect(await sumOf(invoice.id)).toBe('80.00');
  });

  it('WHEN the receipt date is in the future or the number is blank THEN a field error is returned and nothing is booked (AUT-3327)', async () => {
    const invoice = await suite.createInvoice();

    for (const [body, code, field] of [
      [
        { externalReceiptDate: dayFromToday(1) },
        'SETTLEMENT_RECEIPT_DATE_IN_FUTURE',
        'externalReceiptDate',
      ],
      [
        { externalReceiptNumber: '   ' },
        'SETTLEMENT_RECEIPT_NUMBER_REQUIRED',
        'externalReceiptNumber',
      ],
    ] as const) {
      const res = await settle(invoice.id, {
        ...external('20.00', 'K-701'),
        ...body,
      }).expect(400);
      expect(res.body.code).toBe(code);
      expect(res.body.field_issues).toEqual([{ field, code }]);
    }

    const future = await post(
      `/api/invoices/${invoice.id}/transfer-payments`,
      {
        idempotencyKey: randomUUID(),
        bookingDate: dayFromToday(1),
        amount: '20.00',
        reference: 'Zukunft',
      },
    ).expect(400);
    expect(future.body.code).toBe('TRANSFER_DATE_IN_FUTURE');
    expect(await paymentsOf(invoice.id)).toHaveLength(0);
  });

  it('WHEN the date is older than 60 days or before the invoice date THEN receipt and transfer ask back and book once confirmed (AUT-3327)', async () => {
    const invoice = await suite.createInvoice();
    const oldDay = dayFromToday(-61);

    const receipt = {
      ...external('20.00', 'K-801'),
      externalReceiptDate: oldDay,
    };
    const asked = await settle(invoice.id, receipt).expect(409);
    expect(asked.body.code).toBe('PAYMENT_CONFIRMATION_REQUIRED');
    expect(asked.body.paymentWarnings).toEqual([
      { kind: 'BEFORE_INVOICE_DATE', invoiceDate: expect.any(String) },
      { kind: 'OLD_DATE' },
    ]);

    const wire = {
      idempotencyKey: randomUUID(),
      bookingDate: oldDay,
      amount: '20.00',
      reference: 'Alt',
    };
    const path = `/api/invoices/${invoice.id}/transfer-payments`;
    const askedWire = await post(path, wire).expect(409);
    expect(askedWire.body.code).toBe('PAYMENT_CONFIRMATION_REQUIRED');
    expect(await paymentsOf(invoice.id)).toHaveLength(0);

    await settle(invoice.id, { ...receipt, confirmWarnings: true }).expect(201);
    await post(path, { ...wire, confirmWarnings: true }).expect(201);
    expect(await sumOf(invoice.id)).toBe('40.00');
  });

  it('WHEN another invoice already has the receipt number THEN it asks back with a link target and allows a collective receipt (AUT-3327)', async () => {
    const first = await suite.createInvoice();
    const second = await suite.createInvoice();
    await settle(first.id, external('20.00', 'SAMMEL-1')).expect(201);

    const asked = await settle(
      second.id,
      external('20.00', ' sammel-1 '),
    ).expect(409);

    expect(asked.body.paymentWarnings).toEqual([
      {
        kind: 'RECEIPT_NUMBER_USED',
        invoiceId: first.id,
        invoiceNumber: expect.any(String),
      },
    ]);
    expect(await paymentsOf(second.id)).toHaveLength(0);
    await settle(second.id, {
      ...external('20.00', ' sammel-1 '),
      confirmWarnings: true,
    }).expect(201);
    const [booked] = await paymentsOf(second.id);
    expect(booked.external_receipt_number).toBe('sammel-1');
  });

  it('WHEN ACCOUNTING sends a part payment THEN the API returns 403', async () => {
    const invoice = await suite.createInvoice();

    await settle(
      invoice.id,
      external('20.00', 'K-601'),
      suite.accountingToken,
    ).expect(403);

    expect(await paymentsOf(invoice.id)).toHaveLength(0);
  });

  describe('REQUIRED_ACP_RKSV', () => {
    let provider: FiskalySignAtFixtureProvider;

    beforeAll(async () => {
      provider = suite.app.get(FiskalySignAtFixtureProvider);
      await setRksvMode(RksvMode.REQUIRED_ACP_RKSV);
      const entity = await suite.tenantPrisma.legalEntity.findFirstOrThrow({
        where: { tenant_id: suite.tenant.tenantId },
      });
      await suite.tenantPrisma.fiscalRegister.create({
        data: {
          tenant_id: suite.tenant.tenantId,
          site_id: suite.siteId,
          legal_entity_id: entity.id,
          provider: 'FISKALY_SIGN_AT_1_2_6',
          provider_cash_register_id: randomUUID(),
          provider_scu_id: randomUUID(),
          provider_state: 'INITIALIZED',
          env: 'TEST',
        },
      });
    });

    beforeEach(() => provider.contractServer.reset());

    const signedReceipts = (invoiceId: string) =>
      suite.tenantPrisma.fiscalReceipt.findMany({
        where: {
          tenant_id: suite.tenant.tenantId,
          payment: { invoice_id: invoiceId },
          state: 'SIGNED',
        },
        orderBy: { createdAt: 'asc' },
      });

    const signedAmount = (body: unknown) =>
      (
        body as {
          schema: {
            standard_v1: {
              amounts_per_payment_type: Array<{ amount: string }>;
            };
          };
        }
      ).schema.standard_v1.amounts_per_payment_type[0].amount;

    it('WHEN two part payments are collected THEN each is signed with its own amount and a replay books nothing new', async () => {
      const invoice = await suite.createInvoice();
      const key = randomUUID();

      const first = await settle(invoice.id, {
        idempotencyKey: key,
        amount: '20.00',
      }).expect(201);
      expect(first.body.invoiceStatus).toBe('ISSUED');
      await settle(invoice.id, { idempotencyKey: key, amount: '20.00' }).expect(
        201,
      );
      const mismatch = await settle(invoice.id, {
        idempotencyKey: key,
        amount: '30.00',
      }).expect(409);
      expect(mismatch.body.code).toBe('IDEMPOTENCY_MISMATCH');
      const second = await settle(invoice.id, { method: 'CARD' }).expect(201);

      expect(second.body.invoiceStatus).toBe('PAID');
      const receipts = await signedReceipts(invoice.id);
      expect(receipts.map((r) => signedAmount(r.request_body))).toEqual([
        '20.00',
        '100.00',
      ]);
    });

    it('WHEN a part payment receipt is cancelled THEN the invoice stays open with the full amount', async () => {
      const invoice = await suite.createInvoice();
      await settle(invoice.id, { amount: '20.00' }).expect(201);
      const [receipt] = await signedReceipts(invoice.id);

      await post(`/api/fiscal-receipts/${receipt.id}/cancellation`, {
        idempotencyKey: randomUUID(),
      }).expect(201);

      const state = await read(invoice.id);
      expect(state.invoiceStatus).toBe('ISSUED');
      expect(state.outstanding).toBe('120.00');
    });

    it('WHEN the cancellation of a part payment times out THEN no further payment is accepted until it is reconciled', async () => {
      const invoice = await suite.createInvoice();
      const key = randomUUID();
      await settle(invoice.id, { idempotencyKey: key, amount: '20.00' }).expect(
        201,
      );
      const [receipt] = await signedReceipts(invoice.id);
      provider.contractServer.configure({
        putBehavior: 'timeout_maybe_stored',
      });
      await post(`/api/fiscal-receipts/${receipt.id}/cancellation`, {
        idempotencyKey: randomUUID(),
      }).expect(201);
      provider.contractServer.configure({ putBehavior: 'success' });

      const card = await settle(invoice.id, { method: 'CARD' }).expect(422);
      const bank = await transfer(invoice.id, '100.00').expect(409);

      expect(card.body.code).toBe('SETTLEMENT_NOT_IN_SLICE');
      expect(bank.body.code).toBe('TRANSFER_PAYMENT_PENDING');
      expect(await paymentsOf(invoice.id)).toHaveLength(1);
      await post(`/api/invoices/${invoice.id}/settlement/reconcile`, {
        idempotencyKey: key,
      }).expect(201);
      const state = await read(invoice.id);
      expect(state.invoiceStatus).toBe('ISSUED');
      expect(state.outstanding).toBe('120.00');
      await settle(invoice.id, { method: 'CARD' }).expect(201);
    });

    it('WHEN two signed cash requests together exceed the open amount THEN only one is booked', async () => {
      const invoice = await suite.createInvoice();

      const results = await Promise.all([
        settle(invoice.id, { amount: '80.00' }),
        settle(invoice.id, { amount: '80.00' }),
      ]);

      expect(results.filter((res) => res.status === 201)).toHaveLength(1);
      expect(await sumOf(invoice.id)).toBe('80.00');
    });
  });
});
