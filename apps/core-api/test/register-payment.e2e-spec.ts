import { randomUUID } from 'node:crypto';
import { jest } from '@jest/globals';
import { RksvMode, type TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { RegisterContextService } from '../src/cash-register/payment/register-context.service.js';
import { RegisterRecoveryService } from '../src/cash-register/payment/register-recovery.service.js';
import { RegisterSigningService } from '../src/cash-register/payment/register-signing.service.js';
import { RequestContextService } from '../src/common/services/request-context.service.js';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import { EmailProviderResolver } from '../src/notifications/email/email-provider.resolver.js';
import {
  setupAccountingInvoiceSuite,
  type AccountingInvoiceSuite,
} from './helpers/accounting-invoice-suite.js';
import { sendWhileIssueHoldsSite } from './helpers/lock-order.js';
import {
  createRegisterTse,
  deleteRegisterData,
  tseRegisterData,
} from './helpers/register-payment-fixtures.js';
import { normalizePdfText, readPdfText } from './pdf-text-test-utils.js';
import { createRoleBearer } from './helpers/role-session.js';
import { teardownTestApp } from './test-lifecycle.js';

/** AUT-4489: cash and card payments at a German register (spec acceptance cases). */
describe('German register payments (e2e)', () => {
  const tse = createRegisterTse();
  let suite: AccountingInvoiceSuite;
  let registerId: string;
  let base: string;

  beforeAll(async () => {
    suite = await setupAccountingInvoiceSuite('aut4489', 'DE', tse.configure);
    const site = await suite.tenantPrisma.site.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId, id: suite.siteId },
    });
    registerId = (
      await suite.tenantPrisma.cashRegister.create({
        data: tseRegisterData(suite.tenant.tenantId, site),
      })
    ).id;
    await suite.tenantPrisma.legalEntity.updateMany({
      where: { tenant_id: suite.tenant.tenantId },
      data: { rksv_mode: RksvMode.REQUIRED_ACP_TSE },
    });
    base = `/api/sites/${suite.siteId}/register-payments`;
  });

  beforeEach(() => {
    tse.network.down = false;
  });

  afterAll(async () => {
    await deleteRegisterData(suite.prisma, suite.tenant.tenantId);
    await teardownTestApp(suite.app);
  });

  const post = (path: string, body: object = {}, token = suite.authToken) =>
    request(suite.app.getHttpServer())
      .post(`${base}${path}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const get = (path: string, token = suite.authToken) =>
    request(suite.app.getHttpServer())
      .get(`${base}${path}`)
      .set('Authorization', `Bearer ${token}`);

  /** Two hours of labor at 19 %: 50 makes 119.00, 25 makes 59.50. */
  const invoice = async (unitPrice = 50) =>
    (await suite.createInvoice(true, unitPrice)).id;

  async function open(invoiceIds: string[], token?: string) {
    const response = await post(
      `/registers/${registerId}`,
      { idempotencyKey: randomUUID(), invoiceIds },
      token,
    ).expect(200);
    return response.body as { id: string; tseAvailable: boolean };
  }

  const body = (
    lines: [string, string][],
    cash: string,
    card = '0.00',
    extra: object = {},
  ) => ({
    lines: lines.map(([invoiceId, amount]) => ({ invoiceId, amount })),
    cashAmount: cash,
    cardAmount: card,
    ...extra,
  });

  async function payCash(invoiceId: string, amount = '119.00') {
    const { id } = await open([invoiceId]);
    const paid = await post(
      `/${id}/pay`,
      body([[invoiceId, amount]], amount),
    ).expect(200);
    return paid.body as { id: string; state: string };
  }

  const db = () => suite.tenantPrisma;
  const tenantWhere = () => ({ tenant_id: suite.tenant.tenantId });

  const invoiceStatus = async (id: string) =>
    (
      await db().invoice.findFirstOrThrow({
        where: { ...tenantWhere(), id },
      })
    ).status;

  const paymentsOf = async (invoiceId: string) =>
    (
      await db().payment.findMany({
        where: { ...tenantWhere(), invoice_id: invoiceId },
        orderBy: { idempotency_key: 'asc' },
      })
    ).map((row) => [row.method, row.amount.toFixed(2), row.status]);

  const movement = (id: string) =>
    db().cashMovement.findFirstOrThrow({
      where: { ...tenantWhere(), id },
      include: { tenders: true, lines: true },
    });

  const outages = (kind: 'TSE' | 'ACP' | 'PRINTER') =>
    db().registerOutage.findMany({
      where: { ...tenantWhere(), register_id: registerId, kind },
      orderBy: { createdAt: 'asc' },
    });

  const recover = () =>
    suite.app.get(RequestContextService).runAsWorker(
      suite.tenant.tenantId,
      () =>
        suite.app
          .get(RegisterRecoveryService)
          .runTenant(
            suite.tenant.tenantId,
            new Date(Date.now() + 5 * 60_000),
          ),
      { workerId: 'e2e' },
    );

  it('case 3: WHEN 119.00 is paid in cash THEN one signed movement, the invoice is paid and the receipt has a QR code', async () => {
    const invoiceId = await invoice();
    const before = tse.signatures().length;
    const { id } = await open([invoiceId]);

    const paid = await post(
      `/${id}/pay`,
      body([[invoiceId, '119.00']], '119.00', '0.00', { cashGiven: '120.00' }),
    ).expect(200);

    expect(paid.body).toMatchObject({
      state: 'SIGNED',
      total: '119.00',
      change: '1.00',
      qrCodeData: 'V0;synthetic',
    });
    expect(tse.signatures()).toHaveLength(before + 1);
    const call = tse.fake.calls.findLast((entry) => entry.method === 'PUT');
    expect(call?.body).toMatchObject({
      schema: {
        standard_v1: {
          receipt: {
            receipt_type: 'RECEIPT',
            amounts_per_vat_rate: [{ vat_rate: 'NULL', amount: '119.00' }],
            amounts_per_payment_type: [
              { payment_type: 'CASH', amount: '119.00' },
            ],
          },
        },
      },
    });
    expect(await invoiceStatus(invoiceId)).toBe('PAID');
    expect(await paymentsOf(invoiceId)).toEqual([
      ['CASH', '119.00', 'SETTLED'],
    ]);
    expect((await movement(id)).lines).toEqual([
      expect.objectContaining({
        business_case: 'FORDERUNGSAUFLOESUNG',
        vat_key: 5,
        invoice_id: invoiceId,
      }),
    ]);
  });

  it('WHEN an invoice is issued at the same site THEN the cash payment waits for it and is booked', async () => {
    const invoiceId = await invoice();
    const { id } = await open([invoiceId]);

    const paid = await sendWhileIssueHoldsSite(
      {
        prisma: suite.prisma,
        tenantPrisma: suite.tenantPrisma,
        tenantId: suite.tenant.tenantId,
        siteId: suite.siteId,
      },
      () => post(`/${id}/pay`, body([[invoiceId, '119.00']], '119.00')),
    );

    expect(paid.status).toBe(200);
    expect(await invoiceStatus(invoiceId)).toBe('PAID');
  }, 30_000);

  it('cases 5 and 6: WHEN two invoices are paid with cash and card THEN one movement, two tenders, three payments, cash first', async () => {
    const [first, second] = [await invoice(50), await invoice(25)];
    const { id } = await open([first, second]);

    const paid = await post(
      `/${id}/pay`,
      body(
        [
          [first, '119.00'],
          [second, '59.50'],
        ],
        '140.00',
        '38.50',
      ),
    ).expect(200);

    expect(paid.body).toMatchObject({ cash: '140.00', card: '38.50' });
    expect((await movement(id)).tenders).toHaveLength(2);
    expect(await paymentsOf(first)).toEqual([['CASH', '119.00', 'SETTLED']]);
    expect((await paymentsOf(second)).sort()).toEqual([
      ['CARD', '38.50', 'SETTLED'],
      ['CASH', '21.00', 'SETTLED'],
    ]);
    expect(await invoiceStatus(first)).toBe('PAID');
    expect(await invoiceStatus(second)).toBe('PAID');
  });

  it('WHEN one invoice is refused THEN nothing is stored and nothing is signed', async () => {
    const [first, second] = [await invoice(), await invoice(25)];
    const { id } = await open([first, second]);
    const before = tse.signatures().length;

    const refused = await post(
      `/${id}/pay`,
      body(
        [
          [first, '119.00'],
          [second, '60.00'],
        ],
        '179.00',
      ),
    ).expect(422);

    expect(refused.body.code).toBe('SETTLEMENT_AMOUNT_EXCEEDS_OUTSTANDING');
    expect(await paymentsOf(first)).toEqual([]);
    expect((await movement(id)).signing_state).toBe('DRAFT');
    expect((await movement(id)).lines).toEqual([]);
    expect(tse.signatures()).toHaveLength(before);
  });

  it('case 7: WHEN the same request is sent twice THEN one movement and one signature', async () => {
    const invoiceId = await invoice();
    const { id } = await open([invoiceId]);
    const request_ = body([[invoiceId, '119.00']], '119.00');
    const before = tse.signatures().length;

    const first = await post(`/${id}/pay`, request_).expect(200);
    const again = await post(`/${id}/pay`, request_).expect(200);

    expect(again.body.id).toBe(first.body.id);
    expect(again.body.state).toBe('SIGNED');
    expect(tse.signatures()).toHaveLength(before + 1);
    expect(await paymentsOf(invoiceId)).toHaveLength(1);
    const other = await post(
      `/${id}/pay`,
      body([[invoiceId, '119.00']], '0.00', '119.00'),
    ).expect(409);
    expect(other.body.code).toBe('REGISTER_PAYMENT_ALREADY_FINISHED');
  });

  it('case 8: WHEN the answer is lost after the TSE finished THEN it is read by id and stored as signed, without a second signature', async () => {
    const invoiceId = await invoice();
    const before = tse.fake.state.signatureCounter;
    tse.fake.state.loseAnswerTo = { method: 'PUT', path: /\/tx\/[^/]+$/ };
    const { id } = await open([invoiceId]);
    tse.fake.state.loseAnswerTo = { method: 'PUT', path: /\/tx\/[^/]+$/ };

    const paid = await post(
      `/${id}/pay`,
      body([[invoiceId, '119.00']], '119.00'),
    ).expect(200);

    expect(paid.body.state).toBe('SIGNED');
    // One for the start, one for the end.
    expect(tse.fake.state.signatureCounter).toBe(before + 2);
  });

  it('case 9: WHEN the TSE is not reachable THEN the payment is stored unsigned, the outage is logged and it is not signed later', async () => {
    const invoiceId = await invoice();
    tse.network.down = true;
    const opened = await open([invoiceId]);
    expect(opened.tseAvailable).toBe(false);

    const paid = await post(
      `/${opened.id}/pay`,
      body([[invoiceId, '119.00']], '119.00'),
    ).expect(200);

    expect(paid.body).toMatchObject({
      state: 'UNSIGNED_TSE_FAILURE',
      qrCodeData: null,
    });
    expect(await invoiceStatus(invoiceId)).toBe('PAID');
    expect((await outages('TSE')).at(-1)?.ended_at).toBeNull();
    const options = await get(`/options?invoiceId=${invoiceId}`).expect(200);
    expect(options.body.registers).toEqual([
      expect.objectContaining({ tseDown: true }),
    ]);

    tse.network.down = false;
    const before = tse.signatures().length;
    await recover();
    expect(tse.signatures()).toHaveLength(before);
    expect((await movement(opened.id)).signing_state).toBe(
      'UNSIGNED_TSE_FAILURE',
    );

    await payCash(await invoice());
    expect((await outages('TSE')).at(-1)?.ended_at).not.toBeNull();
  });

  it('WHEN the TSE fails only at the end THEN the recovery cancels the open transaction and never finishes it', async () => {
    const invoiceId = await invoice();
    const { id } = await open([invoiceId]);
    tse.network.down = true;
    await post(`/${id}/pay`, body([[invoiceId, '119.00']], '119.00')).expect(
      200,
    );
    tse.network.down = false;

    await recover();

    expect(tse.fake.transactions.get(id)?.state).toBe('CANCELLED');
    expect((await movement(id)).late_answer).toEqual({ state: 'CANCELLED' });
    expect((await movement(id)).signing_state).toBe('UNSIGNED_TSE_FAILURE');
  });

  it('case 10: WHEN two users settle the same open balance THEN one succeeds', async () => {
    const invoiceId = await invoice();
    const [first, second] = [
      await open([invoiceId]),
      await open([invoiceId]),
    ];
    const pay = (id: string) =>
      post(`/${id}/pay`, body([[invoiceId, '119.00']], '119.00'));

    const results = await Promise.all([pay(first.id), pay(second.id)]);

    expect(results.filter((res) => res.status === 200)).toHaveLength(1);
    expect(await paymentsOf(invoiceId)).toHaveLength(1);
  });

  it('case 13: WHEN a cash payment is corrected THEN a signed counter entry, the invoice is open again and a second correction is refused', async () => {
    const invoiceId = await invoice();
    const paid = await payCash(invoiceId);
    const original = await movement(paid.id);

    const corrected = await post(`/${paid.id}/correct`, {
      idempotencyKey: randomUUID(),
      reason: 'Falsche Rechnung',
    }).expect(200);

    expect(corrected.body).toMatchObject({
      state: 'SIGNED',
      total: '-119.00',
      isCorrection: true,
    });
    const counter = await movement(corrected.body.id as string);
    expect(counter.corrects_movement_id).toBe(paid.id);
    expect(counter.lines[0].amount.toFixed(2)).toBe('-119.00');
    expect(await movement(paid.id)).toEqual(original);
    expect(await invoiceStatus(invoiceId)).not.toBe('PAID');
    expect(await paymentsOf(invoiceId)).toEqual([
      ['CASH', '119.00', 'REVERSED'],
    ]);

    const again = await post(`/${paid.id}/correct`, {
      idempotencyKey: randomUUID(),
      reason: 'Nochmal',
    }).expect(409);
    expect(again.body.code).toBe('REGISTER_PAYMENT_ALREADY_CORRECTED');
    const ofCorrection = await post(`/${corrected.body.id}/correct`, {
      idempotencyKey: randomUUID(),
      reason: 'Storno vom Storno',
    }).expect(409);
    expect(ofCorrection.body.code).toBe('REGISTER_PAYMENT_NOT_CORRECTABLE');
    await payCash(invoiceId);
    expect(await invoiceStatus(invoiceId)).toBe('PAID');
  });

  it('case 19: WHEN a user is no member of the site THEN not found', async () => {
    const invoiceId = await invoice();
    const member = await createRoleBearer(
      suite.app,
      suite.prisma,
      suite.tenant,
      suite.siteId,
      'SALES',
    );
    const own = await db().site.findFirstOrThrow({
      where: { ...tenantWhere(), id: suite.siteId },
    });
    const second = await db().site.create({
      data: {
        ...tenantWhere(),
        legal_entity_id: own.legal_entity_id,
        code: 'ZWEI',
        name: 'Zweite Filiale',
      },
    });
    const outsider = await createRoleBearer(
      suite.app,
      suite.prisma,
      suite.tenant,
      second.id,
      'SALES',
    );
    const openBody = () => ({
      idempotencyKey: randomUUID(),
      invoiceIds: [invoiceId],
    });

    await get(`/options?invoiceId=${invoiceId}`, outsider).expect(404);
    await get(`?invoiceId=${invoiceId}`, outsider).expect(404);
    await post(`/registers/${registerId}`, openBody(), outsider).expect(404);

    await get(`/options?invoiceId=${invoiceId}`, member).expect(200);
    await post(`/registers/${registerId}`, openBody(), member).expect(200);
  });

  it('WHEN a technician tries any register payment route THEN 403', async () => {
    const token = await createRoleBearer(
      suite.app,
      suite.prisma,
      suite.tenant,
      suite.siteId,
      'TECH',
    );
    const id = randomUUID();
    await get('/options?invoiceId=x', token).expect(403);
    await get('?invoiceId=x', token).expect(403);
    await get(`/${id}`, token).expect(403);
    await post(`/registers/${registerId}`, {}, token).expect(403);
    for (const path of ['pay', 'cancel', 'correct', 'receipt/print']) {
      await post(`/${id}/${path}`, {}, token).expect(403);
    }
    await post(`/${id}/receipt/offer`, {}, token).expect(403);
  });

  it('case 20: WHEN a bank transfer is booked THEN it works as before and is not in the register', async () => {
    const invoiceId = await invoice();
    const movements = await db().cashMovement.count({ where: tenantWhere() });

    await request(suite.app.getHttpServer())
      .post(`/api/invoices/${invoiceId}/transfer-payments`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .send({
        idempotencyKey: randomUUID(),
        bookingDate: viennaToday(),
        amount: '119.00',
        reference: 'Überweisung',
      })
      .expect(201);

    expect(await db().cashMovement.count({ where: tenantWhere() })).toBe(
      movements,
    );
    expect(await invoiceStatus(invoiceId)).toBe('PAID');
  });

  it('case 21: WHEN the dialog is closed without payment THEN the transaction is cancelled, the movement stays and there is no receipt', async () => {
    const invoiceId = await invoice();
    const { id } = await open([invoiceId]);

    const cancelled = await post(`/${id}/cancel`).expect(200);

    expect(cancelled.body.state).toBe('CANCELLED');
    expect(tse.fake.transactions.get(id)?.state).toBe('CANCELLED');
    expect((await movement(id)).number).toBeGreaterThan(0);
    expect(await paymentsOf(invoiceId)).toEqual([]);
    const receipt = await post(`/${id}/receipt/print`, {
      format: 'A4',
    }).expect(422);
    expect(receipt.body.code).toBe('REGISTER_RECEIPT_NOT_AVAILABLE');
  });

  it('case 22: WHEN the server stops after PENDING was stored THEN the job sets the final state with one signature', async () => {
    const invoiceId = await invoice();
    const { id } = await open([invoiceId]);
    const crash = jest
      .spyOn(suite.app.get(RegisterSigningService), 'sign')
      .mockRejectedValueOnce(new Error('server stopped'));
    await post(`/${id}/pay`, body([[invoiceId, '119.00']], '119.00')).expect(
      500,
    );
    crash.mockRestore();
    expect((await movement(id)).signing_state).toBe('PENDING');
    const before = tse.signatures().length;

    await recover();
    await recover();

    expect((await movement(id)).signing_state).toBe('SIGNED');
    expect(tse.signatures()).toHaveLength(before + 1);
    expect(await invoiceStatus(invoiceId)).toBe('PAID');
  });

  it('case 23: WHEN a TEST register is used by a production company THEN the payment is refused', async () => {
    const invoiceId = await invoice();
    // Only the register check runs as in production; sign-in stays the test one.
    const context = suite.app.get(RegisterContextService);
    const check = context.assertTakesPayments.bind(context);
    const production = jest
      .spyOn(context, 'assertTakesPayments')
      .mockImplementation(async (...args) => {
        const environment = process.env.NODE_ENV;
        process.env.NODE_ENV = 'production';
        try {
          await check(...args);
        } finally {
          process.env.NODE_ENV = environment;
        }
      });
    try {
      const refused = await post(`/registers/${registerId}`, {
        idempotencyKey: randomUUID(),
        invoiceIds: [invoiceId],
      }).expect(422);
      expect(refused.body.code).toBe('FISCAL_REGISTER_NOT_LIVE');
    } finally {
      production.mockRestore();
    }
  });

  it('case 16: WHEN the start of a live register is answered from the test environment THEN refused, no money taken', async () => {
    const invoiceId = await invoice();
    await db().cashRegister.update({
      where: { id: registerId, tenant_id: suite.tenant.tenantId },
      data: { env: 'LIVE' },
    });
    try {
      const refused = await post(`/registers/${registerId}`, {
        idempotencyKey: randomUUID(),
        invoiceIds: [invoiceId],
      }).expect(422);
      expect(refused.body.code).toBe('REGISTER_PAYMENT_TSE_ENVIRONMENT');
    } finally {
      await db().cashRegister.update({
        where: { id: registerId, tenant_id: suite.tenant.tenantId },
        data: { env: 'TEST' },
      });
    }
    expect(await paymentsOf(invoiceId)).toEqual([]);
    expect(await invoiceStatus(invoiceId)).not.toBe('PAID');
  });

  it('case 24: WHEN a paper receipt is entered later THEN a movement signed now keeps the original time and number', async () => {
    const invoiceId = await invoice();
    const { id } = await open([invoiceId]);
    const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
    const halfAgo = new Date(Date.now() - 1_800_000).toISOString();

    const paid = await post(
      `/${id}/pay`,
      body([[invoiceId, '119.00']], '119.00', '0.00', {
        lateEntry: {
          paperTime: hourAgo,
          paperNumber: 'H-17',
          outageStart: hourAgo,
          outageEnd: halfAgo,
          reason: 'Internet ausgefallen',
        },
      }),
    ).expect(200);

    expect(paid.body.state).toBe('SIGNED');
    const stored = await movement(id);
    expect(stored.original_receipt_number).toBe('H-17');
    expect(stored.original_time?.toISOString()).toBe(hourAgo);
    expect(await outages('ACP')).toEqual([
      expect.objectContaining({ reason: 'Internet ausgefallen' }),
    ]);
  });

  it('case 25 and reprint: WHEN the printer does not work THEN it is logged and the electronic receipt is still possible; a reprint is stored with user and time and signs nothing', async () => {
    const paid = await payCash(await invoice());
    const before = tse.signatures().length;

    await post(`/${paid.id}/receipt/offer`, {
      kind: 'PRINTER_BROKEN',
      reason: 'Papierstau',
    }).expect(200);
    const noConsent = await post(`/${paid.id}/receipt/offer`, {
      kind: 'SCREEN',
    }).expect(422);
    expect(noConsent.body.code).toBe('REGISTER_RECEIPT_CONSENT_REQUIRED');
    const offered = await post(`/${paid.id}/receipt/offer`, {
      kind: 'SCREEN',
      consent: true,
    }).expect(200);

    expect(offered.body.receiptOffered).toBe(true);
    expect(await outages('PRINTER')).toEqual([
      expect.objectContaining({ reason: 'Papierstau' }),
    ]);
    const print = async (format: 'THERMAL' | 'A4') => {
      const response = await post(`/${paid.id}/receipt/print`, { format })
        .buffer(true)
        .parse((res, done) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => done(null, Buffer.concat(chunks)));
        })
        .expect(200);
      expect(response.headers['content-type']).toContain('application/pdf');
      const { text } = await readPdfText(response.body as Buffer);
      return normalizePdfText(text);
    };
    const first = await print('THERMAL');
    const second = await print('THERMAL');

    expect(first).not.toContain('Kopie');
    expect(second).toContain('Kopie');
    expect(normalizePdfText(second.replace('Kopie', ''))).toBe(first);
    const prints = await db().cashReceiptEvent.findMany({
      where: { ...tenantWhere(), movement_id: paid.id, kind: 'PRINTED' },
    });
    expect(prints).toHaveLength(2);
    expect(prints[1].user_id).toBeTruthy();
    expect(prints[1].createdAt).toBeInstanceOf(Date);
    expect(tse.signatures()).toHaveLength(before);
  });

  it('WHEN the receipt is sent by e-mail THEN the billed customer gets it with the PDF and the offer is recorded', async () => {
    const paid = await payCash(await invoice());
    await db().customer.updateMany({
      where: tenantWhere(),
      data: { email: 'kunde@example.test' },
    });
    const send = jest
      .fn<(message: unknown, options: unknown) => Promise<object>>()
      .mockResolvedValue({ providerMessageId: 'fake-1' });
    const resolver = jest
      .spyOn(suite.app.get(EmailProviderResolver), 'resolve')
      .mockReturnValue({ send } as never);
    process.env.NOTIFICATION_EMAIL_MODE = 'fake';
    process.env.NOTIFICATION_EMAIL_FROM_ADDRESS = 'kasse@example.test';
    try {
      await post(`/${paid.id}/receipt/offer`, {
        kind: 'EMAIL',
        consent: true,
      }).expect(200);
    } finally {
      delete process.env.NOTIFICATION_EMAIL_MODE;
      delete process.env.NOTIFICATION_EMAIL_FROM_ADDRESS;
      resolver.mockRestore();
    }

    expect(send.mock.calls[0][0]).toMatchObject({
      to: 'kunde@example.test',
      attachments: [{ contentType: 'application/pdf' }],
    });
    expect(
      await db().cashReceiptEvent.count({
        where: { ...tenantWhere(), movement_id: paid.id, kind: 'EMAIL' },
      }),
    ).toBe(1);
  });
});
