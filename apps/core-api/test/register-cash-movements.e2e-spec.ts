import { randomUUID } from 'node:crypto';
import {
  InvoiceStatus,
  PaymentMethod,
  PaymentStatus,
  RksvMode,
  TenantMemberRole,
} from '@prisma/client';
import request from 'supertest';
import { PdfStorage } from '../src/common/pdf/pdf-storage.js';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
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
import { createRoleBearer } from './helpers/role-session.js';
import { teardownTestApp } from './test-lifecycle.js';

// Old-system documents are from an earlier year than the run.
const earlierYear = Number(viennaToday().slice(0, 4)) - 2;
const oldInvoiceDate = `${earlierYear}-03-01`;
const oldCreditNoteDate = `${earlierYear}-04-01`;

/** AUT-4490: cash movements, the safe, refunds and old-system invoices at a German register. */
describe('German register cash movements (e2e)', () => {
  const tse = createRegisterTse();
  let suite: AccountingInvoiceSuite;
  let registerId: string;
  let secondId: string;
  let salesToken: string;
  let techToken: string;
  let accountingToken: string;
  const storedVouchers: string[] = [];

  beforeAll(async () => {
    suite = await setupAccountingInvoiceSuite('aut4490', 'DE', (builder) =>
      tse
        .configure(builder)
        .overrideProvider(PdfStorage)
        .useValue({
          publishImmutableObject: (input: { key: string }) => {
            storedVouchers.push(input.key);
            return Promise.resolve();
          },
        }),
    );
    const site = await suite.tenantPrisma.site.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId, id: suite.siteId },
    });
    const create = async (name: string) =>
      (
        await suite.tenantPrisma.cashRegister.create({
          data: tseRegisterData(suite.tenant.tenantId, site, name),
        })
      ).id;
    registerId = await create('Werkstatt');
    secondId = await create('Teile');
    await suite.tenantPrisma.legalEntity.updateMany({
      where: { tenant_id: suite.tenant.tenantId },
      data: { rksv_mode: RksvMode.REQUIRED_ACP_TSE },
    });
    const bearer = (role: TenantMemberRole) =>
      createRoleBearer(
        suite.app,
        suite.prisma,
        suite.tenant,
        suite.siteId,
        role,
      );
    salesToken = await bearer(TenantMemberRole.SALES);
    techToken = await bearer(TenantMemberRole.TECH);
    accountingToken = await bearer(TenantMemberRole.ACCOUNTING);
  });

  afterAll(async () => {
    await deleteRegisterData(suite.prisma, suite.tenant.tenantId);
    await teardownTestApp(suite.app);
  });

  const base = () => `/api/sites/${suite.siteId}/cash-book`;
  const post = (path: string, body: object, token = suite.authToken) =>
    request(suite.app.getHttpServer())
      .post(`${base()}${path}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  const at = (path: string, register = registerId) =>
    `/registers/${register}${path}`;

  async function book(register = registerId) {
    const res = await request(suite.app.getHttpServer())
      .get(`${base()}?registerId=${register}`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .expect(200);
    const body = res.body as {
      safeBalance: string;
      registers: { id: string; expectedCash: string }[];
      entries: Record<string, unknown>[];
    };
    return {
      ...body,
      cash: body.registers.find((row) => row.id === register)!.expectedCash,
    };
  }

  const transfer = (
    direction: 'IN' | 'OUT',
    counterparty: 'BANK' | 'SAFE' | 'REGISTER',
    amount: string,
    extra: object = {},
  ) =>
    post(at('/transfers'), {
      idempotencyKey: randomUUID(),
      direction,
      counterparty,
      amount,
      ...extra,
    });

  const movement = (id: string) =>
    suite.tenantPrisma.cashMovement.findFirstOrThrow({
      where: { id, tenant_id: suite.tenant.tenantId },
      include: { lines: true, tenders: true },
    });

  /** Brings the till to exactly this amount. */
  async function tillAt(amount: number) {
    const difference = amount - Number((await book()).cash);
    if (difference === 0) return;
    await transfer(
      difference > 0 ? 'IN' : 'OUT',
      'BANK',
      Math.abs(difference).toFixed(2),
    ).expect(200);
  }

  const oldPayment = (number: string, extra: object = {}) =>
    post(at('/old-payments'), {
      idempotencyKey: randomUUID(),
      customerName: 'Erika Beispiel',
      documents: [{ number, date: oldInvoiceDate, amount: '250.00' }],
      tender: 'CASH',
      ...extra,
    });

  const oldPayout = (creditNoteNumber: string, extra: object = {}) =>
    post(at('/old-payouts'), {
      idempotencyKey: randomUUID(),
      customerName: 'Erika Beispiel',
      creditNoteNumber,
      creditNoteDate: oldCreditNoteDate,
      oldInvoiceNumber: 'ALT-77',
      amount: '10.00',
      tender: 'CASH',
      ...extra,
    });

  it('case 11: WHEN 100.00 is taken to the bank with 80.00 in the till THEN it is refused', async () => {
    await tillAt(80);

    const refused = await transfer('OUT', 'BANK', '100.00').expect(422);

    expect(refused.body.code).toBe('CASH_BELOW_ZERO');
    expect((await book()).cash).toBe('80.00');
  });

  it('WHEN 3,000.00 go to the safe and 2,800.00 from the safe to the bank THEN safe 200.00 and the till is unchanged by the second step', async () => {
    await tillAt(3500);
    const signaturesBefore = tse.signatures().length;
    const toSafe = await transfer('OUT', 'SAFE', '3000.00').expect(200);
    const till = (await book()).cash;
    expect(till).toBe('500.00');
    expect(tse.signatures()).toHaveLength(signaturesBefore + 1);

    await post('/safe/bank-deposits', {
      idempotencyKey: randomUUID(),
      amount: '2800.00',
    }).expect(204);

    const after = await book();
    expect(after).toMatchObject({ cash: till, safeBalance: '200.00' });
    // Safe to bank touches no till: no movement and no signature.
    expect(tse.signatures()).toHaveLength(signaturesBefore + 1);
    const stored = await movement((toSafe.body as { ids: string[] }).ids[0]);
    expect(stored).toMatchObject({
      counterparty: 'SAFE',
      signing_state: 'SIGNED',
      lines: [expect.objectContaining({ business_case: 'GELDTRANSIT' })],
    });
  });

  it('WHEN more than the safe holds leaves it THEN it is refused', async () => {
    const toBank = await post('/safe/bank-deposits', {
      idempotencyKey: randomUUID(),
      amount: '200.01',
    }).expect(422);
    const toTill = await transfer('IN', 'SAFE', '200.01').expect(422);

    expect([toBank.body.code, toTill.body.code]).toEqual([
      'CASH_SAFE_BELOW_ZERO',
      'CASH_SAFE_BELOW_ZERO',
    ]);
    expect((await book()).safeBalance).toBe('200.00');
  });

  it('WHEN the safe count differs THEN a note is required and the balance follows the count', async () => {
    const count = (body: object) =>
      post('/safe/counts', { idempotencyKey: randomUUID(), ...body });

    const refused = await count({ counted: '190.00' }).expect(422);
    expect(refused.body.code).toBe('CASH_SAFE_NOTE_REQUIRED');
    await count({ counted: '190.00', note: 'Zehner fehlt' }).expect(204);

    expect((await book()).safeBalance).toBe('190.00');
  });

  it('WHEN an invoice is issued at the same site THEN the safe count waits for it and is stored', async () => {
    const { safeBalance } = await book();
    // The row both requests lock; a tenant without it has nothing to wait for.
    await suite.tenantPrisma.financeSettings.upsert({
      where: { tenant_id: suite.tenant.tenantId },
      update: {},
      create: {
        tenant_id: suite.tenant.tenantId,
        workshop_order_prefix: 'WO-SAFE-',
      },
    });

    const response = await sendWhileIssueHoldsSite(
      {
        prisma: suite.prisma,
        tenantPrisma: suite.tenantPrisma,
        tenantId: suite.tenant.tenantId,
        siteId: suite.siteId,
      },
      () =>
        post('/safe/counts', {
          idempotencyKey: randomUUID(),
          counted: safeBalance,
        }),
    );

    expect(response.status).toBe(204);
    expect((await book()).safeBalance).toBe(safeBalance);
  }, 30_000);

  it('WHEN money moves to another till THEN two linked movements are signed', async () => {
    const res = await transfer('OUT', 'REGISTER', '50.00', {
      targetRegisterId: secondId,
    }).expect(200);

    const [out, into] = await Promise.all(
      (res.body as { ids: string[] }).ids.map(movement),
    );
    expect(out.transfer_group_id).toBe(into.transfer_group_id);
    expect([out.register_id, into.register_id]).toEqual([registerId, secondId]);
    expect([out.signing_state, into.signing_state]).toEqual([
      'SIGNED',
      'SIGNED',
    ]);
    expect((await book(secondId)).cash).toBe('50.00');
  });

  it('WHEN a small expense is booked with its voucher THEN the VAT rate of the voucher is signed, negative', async () => {
    const before = (await book()).cash;

    const res = await request(suite.app.getHttpServer())
      .post(`${base()}${at('/expenses')}`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .field('idempotencyKey', randomUUID())
      .field('amount', '11.90')
      .field('purpose', 'Briefmarken')
      .field('vatRate', '19')
      .attach('voucher', Buffer.from('%PDF-1.4 voucher'), 'beleg.pdf')
      .expect(200);

    expect(storedVouchers).toHaveLength(1);
    const call = tse.fake.calls.findLast((entry) => entry.method === 'PUT');
    expect(call?.body).toMatchObject({
      schema: {
        standard_v1: {
          receipt: {
            amounts_per_vat_rate: [{ vat_rate: 'NORMAL', amount: '-11.90' }],
          },
        },
      },
    });
    const stored = await movement((res.body as { ids: string[] }).ids[0]);
    expect(stored.lines[0]).toMatchObject({
      business_case: 'AUSZAHLUNG',
      vat_key: 1,
    });
    expect(Number((await book()).cash)).toBeCloseTo(Number(before) - 11.9, 2);
  });

  it('WHEN a sales member books above the limit THEN a second person has to confirm first', async () => {
    const body = { amount: '150.00', reason: 'Schrottverkauf' };
    const refused = await post(
      at('/other-income'),
      { idempotencyKey: randomUUID(), ...body },
      salesToken,
    ).expect(403);
    expect(refused.body.code).toBe('CASH_APPROVAL_REQUIRED');

    const access = `/api/sites/${suite.siteId}/cash-registers/${registerId}`;
    const asked = await request(suite.app.getHttpServer())
      .post(`${access}/clearances/expense`)
      .set('Authorization', `Bearer ${salesToken}`)
      .send({ amount: 150 })
      .expect(200);
    const { approvalId } = asked.body as { approvalId: string };
    await request(suite.app.getHttpServer())
      .post(`${access}/approvals/${approvalId}/confirm`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .expect(200);

    await post(
      at('/other-income'),
      { idempotencyKey: randomUUID(), approvalId, ...body },
      salesToken,
    ).expect(200);
    await post(
      at('/other-income'),
      { idempotencyKey: randomUUID(), approvalId, ...body },
      salesToken,
    ).expect(403);
  });

  it('WHEN the company has no private owner THEN a private withdrawal is refused, else booked', async () => {
    await tillAt(100);
    const withdraw = () =>
      post(at('/private-movements'), {
        idempotencyKey: randomUUID(),
        kind: 'WITHDRAWAL',
        amount: '5.00',
      });

    const refused = await withdraw().expect(422);
    expect(refused.body.code).toBe('CASH_PRIVATE_NOT_ALLOWED');

    await suite.tenantPrisma.legalEntity.updateMany({
      where: { tenant_id: suite.tenant.tenantId },
      data: { private_owner: true },
    });
    await withdraw().expect(200);
    expect((await book()).cash).toBe('95.00');
  });

  it('case 29: WHEN an old invoice of 250.00 is paid in cash THEN a signed movement and no payment row', async () => {
    const before = Number((await book()).cash);
    const payments = () =>
      suite.tenantPrisma.payment.count({
        where: { tenant_id: suite.tenant.tenantId },
      });
    const paymentsBefore = await payments();

    const res = await oldPayment('ALT-1').expect(200);

    const stored = await movement((res.body as { ids: string[] }).ids[0]);
    expect(stored.signing_state).toBe('SIGNED');
    expect(stored.lines[0]).toMatchObject({
      business_case: 'FORDERUNGSAUFLOESUNG',
      old_document_number: 'ALT-1',
      invoice_id: null,
    });
    const call = tse.fake.calls.findLast((entry) => entry.method === 'PUT');
    expect(call?.body).toMatchObject({
      schema: {
        standard_v1: {
          receipt: {
            amounts_per_vat_rate: [{ vat_rate: 'NULL', amount: '250.00' }],
          },
        },
      },
    });
    expect(await payments()).toBe(paymentsBefore);
    expect(Number((await book()).cash)).toBe(before + 250);
  });

  it('case 30: WHEN the old number or date is missing THEN the payment is refused', async () => {
    for (const document of [
      { number: '  ', date: oldInvoiceDate, amount: '1.00' },
      { number: 'ALT-2', amount: '1.00' },
    ]) {
      await oldPayment('ALT-2', { documents: [document] }).expect(400);
    }
  });

  it('case 31: WHEN an old number is taken again THEN only after confirmation, and a corrected payment does not count', async () => {
    const first = await oldPayment('ALT-3').expect(200);
    const firstId = (first.body as { ids: string[] }).ids[0];

    const refused = await oldPayment('alt-3').expect(409);
    expect(refused.body.code).toBe('CASH_OLD_NUMBER_ALREADY_PAID');
    const notice = await request(suite.app.getHttpServer())
      .get(`${base()}/old-documents?kind=payment&number=ALT-3`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .expect(200);
    expect(notice.body).toMatchObject({
      earlier: { amount: '250.00', registerName: 'Werkstatt' },
    });

    await request(suite.app.getHttpServer())
      .post(`/api/sites/${suite.siteId}/register-payments/${firstId}/correct`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .send({ idempotencyKey: randomUUID(), reason: 'Falscher Betrag' })
      .expect(200);

    await oldPayment('ALT-3').expect(200);
    await oldPayment('ALT-3', { confirmAlreadyPaid: true }).expect(200);
  });

  it('WHEN a second payout names the same credit note of accounting THEN only after confirmation', async () => {
    await tillAt(100);
    await oldPayout('GS-9').expect(200);

    const refused = await oldPayout('GS-9').expect(409);
    expect(refused.body.code).toBe('CASH_OLD_NUMBER_ALREADY_PAID');
    await oldPayout('GS-9', { confirmAlreadyPaid: true }).expect(200);
    expect((await book()).cash).toBe('80.00');
  });

  it('WHEN the old invoice was paid by card and is paid back in cash THEN a reason is required', async () => {
    await oldPayment('ALT-4', { tender: 'CARD' }).expect(200);
    const back = (extra: object = {}) =>
      oldPayout('GS-10', { oldInvoiceNumber: 'ALT-4', ...extra });

    const refused = await back().expect(409);
    expect(refused.body.code).toBe('CASH_REFUND_REASON_REQUIRED');
    await back({ reason: 'Karte gesperrt' }).expect(200);
  });

  /** An issued, paid invoice whose customer has a credit of 30.00. */
  async function creditOf30(method: PaymentMethod) {
    const invoice = await suite.createInvoice(true, 50);
    const row = await suite.tenantPrisma.invoice.findFirstOrThrow({
      where: { id: invoice.id, tenant_id: suite.tenant.tenantId },
    });
    await suite.tenantPrisma.payment.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        invoice_id: invoice.id,
        site_id: suite.siteId,
        legal_entity_id: row.legal_entity_id!,
        status: PaymentStatus.SETTLED,
        method,
        amount: (Number(invoice.total_gross) + 30).toFixed(2),
        currency: 'EUR',
        idempotency_key: `credit:${randomUUID()}`,
        request_hash: 'credit-seed',
      },
    });
    await suite.tenantPrisma.invoice.update({
      where: { id: invoice.id, tenant_id: suite.tenant.tenantId },
      data: { status: InvoiceStatus.PAID },
    });
    return invoice.id;
  }

  const creditPayout = (invoiceId: string, body: object) =>
    request(suite.app.getHttpServer())
      .post(`/api/invoices/${invoiceId}/credit-payouts`)
      .set('Authorization', `Bearer ${suite.accountingToken}`)
      .send({
        idempotencyKey: randomUUID(),
        bookingDate: viennaToday(),
        amount: '30.00',
        reference: 'Rueckzahlung',
        ...body,
      });

  it('WHEN a payout names no payment way THEN the server refuses it', async () => {
    const invoiceId = await creditOf30(PaymentMethod.CASH);

    await creditPayout(invoiceId, {}).expect(400);
    const noRegister = await creditPayout(invoiceId, {
      payoutWay: 'CASH',
    }).expect(409);
    expect(noRegister.body.code).toBe('CASH_PAYOUT_REGISTER_REQUIRED');
  });

  it('case 14: WHEN a credit of 30.00 is paid out in cash THEN a signed movement of -30.00 and a linked payout row', async () => {
    await tillAt(100);
    const invoiceId = await creditOf30(PaymentMethod.CASH);

    const res = await creditPayout(invoiceId, {
      payoutWay: 'CASH',
      registerId,
    }).expect(201);

    expect((res.body as { invoiceCredit: string }).invoiceCredit).toBe('0.00');
    const row = await suite.tenantPrisma.payment.findFirstOrThrow({
      where: {
        tenant_id: suite.tenant.tenantId,
        invoice_id: invoiceId,
        method: PaymentMethod.CREDIT_REFUND,
      },
    });
    expect(row).toMatchObject({ status: 'SETTLED', payout_way: 'CASH' });
    expect(row.amount.toFixed(2)).toBe('-30.00');
    const stored = await movement(row.cash_movement_id!);
    expect(stored.signing_state).toBe('SIGNED');
    expect(stored.tenders[0].amount.toFixed(2)).toBe('-30.00');
    // No credit note: the receipt must not call the invoice one.
    expect(stored.request_body).toMatchObject({
      invoices: [expect.objectContaining({ overpayment: true })],
    });
    expect((await book()).cash).toBe('70.00');

    // Correcting the refund at the register makes the credit available again.
    await request(suite.app.getHttpServer())
      .post(`/api/sites/${suite.siteId}/register-payments/${stored.id}/correct`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .send({ idempotencyKey: randomUUID(), reason: 'Falsch' })
      .expect(200);
    const after = await request(suite.app.getHttpServer())
      .get(`/api/invoices/${invoiceId}/settlement`)
      .set('Authorization', `Bearer ${suite.accountingToken}`)
      .expect(200);
    expect(after.body).toMatchObject({
      invoiceCredit: '30.00',
      invoiceStatus: 'PAID',
    });
    expect((await book()).cash).toBe('100.00');
  });

  it('WHEN a card payment is paid back in cash THEN a reason is required, and the dialog is told how it was paid', async () => {
    await tillAt(100);
    const invoiceId = await creditOf30(PaymentMethod.CARD);
    const options = await request(suite.app.getHttpServer())
      .get(`/api/invoices/${invoiceId}/credit-payout-options`)
      .set('Authorization', `Bearer ${suite.accountingToken}`)
      .expect(200);
    expect(options.body).toMatchObject({
      register: 'ACP_REGISTER',
      paidBy: ['CARD'],
    });

    const way = { payoutWay: 'CASH', registerId };
    const refused = await creditPayout(invoiceId, way).expect(409);
    expect(refused.body.code).toBe('CASH_REFUND_REASON_REQUIRED');
    await creditPayout(invoiceId, {
      ...way,
      reason: 'Karte nicht zur Hand',
    }).expect(201);
  });

  /** An invoice paid in full and then credited in full by a finalized credit note. */
  async function creditedInvoice() {
    const invoice = await suite.createInvoice(true, 50);
    const where = { id: invoice.id, tenant_id: suite.tenant.tenantId };
    const row = await suite.tenantPrisma.invoice.findFirstOrThrow({ where });
    await suite.tenantPrisma.payment.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        invoice_id: invoice.id,
        site_id: suite.siteId,
        legal_entity_id: row.legal_entity_id!,
        status: PaymentStatus.SETTLED,
        method: PaymentMethod.CASH,
        amount: Number(invoice.total_gross).toFixed(2),
        currency: 'EUR',
        idempotency_key: `credited:${randomUUID()}`,
        request_hash: 'credit-seed',
      },
    });
    await suite.tenantPrisma.invoice.update({
      where,
      data: { status: InvoiceStatus.PAID },
    });
    const draft = await request(suite.app.getHttpServer())
      .post(`/api/invoices/${invoice.id}/credit-notes`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .send({ date: viennaToday(), reason: 'Ruecknahme', mode: 'FULL' })
      .expect(201);
    const { id } = draft.body as { id: string };
    await request(suite.app.getHttpServer())
      .post(`/api/credit-notes/${id}/finalize`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .send({ expectedVersion: 1, idempotencyKey: `credit-${randomUUID()}` })
      .expect(201);
    const creditNote = await suite.tenantPrisma.creditNote.findFirstOrThrow({
      where: { id, tenant_id: suite.tenant.tenantId },
    });
    return {
      invoiceId: invoice.id,
      invoiceNumber: row.invoice_number,
      creditNote,
    };
  }

  it('case 14: WHEN the credit of a finalized credit note is paid out THEN the movement and the receipt name it', async () => {
    await tillAt(100);
    const { invoiceId, invoiceNumber, creditNote } = await creditedInvoice();

    await creditPayout(invoiceId, {
      payoutWay: 'CASH',
      registerId,
    }).expect(201);

    const row = await suite.tenantPrisma.payment.findFirstOrThrow({
      where: {
        tenant_id: suite.tenant.tenantId,
        invoice_id: invoiceId,
        method: PaymentMethod.CREDIT_REFUND,
      },
    });
    const stored = await movement(row.cash_movement_id!);
    expect(stored.lines[0]).toMatchObject({
      credit_note_id: creditNote.id,
      invoice_id: null,
    });
    expect(stored.request_body).toMatchObject({
      invoices: [
        {
          number: creditNote.credit_number,
          refund: true,
          oldInvoice: invoiceNumber,
        },
      ],
    });
  });

  it('WHEN a payout is refused because the till is short THEN the same request succeeds once it covers it', async () => {
    const invoiceId = await creditOf30(PaymentMethod.CASH);
    const body = {
      idempotencyKey: randomUUID(),
      payoutWay: 'CASH',
      registerId,
    };
    await tillAt(0);

    const refused = await creditPayout(invoiceId, body).expect(422);
    expect(refused.body.code).toBe('CASH_BELOW_ZERO');
    await tillAt(100);
    await creditPayout(invoiceId, body).expect(201);

    expect((await book()).cash).toBe('70.00');
  });

  it('WHEN a correction is refused because the till is short THEN the same request succeeds once it covers it', async () => {
    await tillAt(0);
    const booked = await post(at('/other-income'), {
      idempotencyKey: randomUUID(),
      amount: '50.00',
      reason: 'Schrott',
    }).expect(200);
    await tillAt(0);
    const [movementId] = (booked.body as { ids: string[] }).ids;
    const body = { idempotencyKey: randomUUID(), reason: 'Falsch' };
    const correct = () =>
      request(suite.app.getHttpServer())
        .post(
          `/api/sites/${suite.siteId}/register-payments/${movementId}/correct`,
        )
        .set('Authorization', `Bearer ${suite.authToken}`)
        .send(body);

    const refused = await correct().expect(422);
    expect(refused.body.code).toBe('CASH_BELOW_ZERO');
    await tillAt(50);
    await correct().expect(200);

    expect((await book()).cash).toBe('0.00');
  });

  it('WHEN there are more safe entries than one page THEN the older ones follow the cursor', async () => {
    type Page = {
      safeBalance: string;
      entries: { id: string }[];
      safeEntries: { id: string }[];
      safeEntriesNextCursor: string | null;
    };
    const page = async (query = '') =>
      (
        await request(suite.app.getHttpServer())
          .get(`${base()}?registerId=${registerId}${query}`)
          .set('Authorization', `Bearer ${suite.authToken}`)
          .expect(200)
      ).body as Page;
    const counted = (await page()).safeBalance;
    // A count without a difference: an entry that changes no balance.
    for (let index = 0; index < 51; index += 1) {
      await post('/safe/counts', {
        idempotencyKey: randomUUID(),
        counted,
      }).expect(204);
    }

    const first = await page();
    const older = await page(`&safeCursor=${first.safeEntriesNextCursor}`);
    const afterNewest = await page(`&entriesCursor=${first.entries[0].id}`);

    expect(first.safeEntries).toHaveLength(50);
    expect(older.safeEntries.length).toBeGreaterThan(0);
    const firstIds = new Set(first.safeEntries.map((entry) => entry.id));
    expect(older.safeEntries.some((entry) => firstIds.has(entry.id))).toBe(
      false,
    );
    expect(afterNewest.entries[0].id).toBe(first.entries[1].id);
  });

  it('WHEN sales, technicians or another site try THEN they are refused', async () => {
    const payout = {
      idempotencyKey: randomUUID(),
      customerName: 'x',
      creditNoteNumber: 'GS-1',
      creditNoteDate: oldCreditNoteDate,
      oldInvoiceNumber: 'A',
      amount: '1.00',
      tender: 'CASH',
    };
    await post(at('/old-payouts'), payout, salesToken).expect(403);
    await post(
      at('/private-movements'),
      { idempotencyKey: randomUUID(), kind: 'DEPOSIT', amount: '1.00' },
      salesToken,
    ).expect(403);
    await request(suite.app.getHttpServer())
      .get(base())
      .set('Authorization', `Bearer ${techToken}`)
      .expect(403);
    for (const path of [
      at('/transfers'),
      at('/expenses'),
      at('/other-income'),
      at('/old-payments'),
      '/safe/counts',
      '/safe/bank-deposits',
    ]) {
      await post(path, {}, techToken).expect(403);
    }
    for (const path of ['/safe/counts', '/safe/bank-deposits']) {
      await post(path, {}, salesToken).expect(403);
      // Accounting passes the right and fails on the empty body only.
      await post(path, {}, accountingToken).expect(400);
    }
    const get = (path: string, token: string) =>
      request(suite.app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${token}`);
    for (const path of [
      '/old-documents?kind=payment&number=A',
      `/movements/${randomUUID()}/voucher`,
    ]) {
      await get(`${base()}${path}`, techToken).expect(403);
    }
    await get(
      `/api/invoices/${randomUUID()}/credit-payout-options`,
      salesToken,
    ).expect(403);
    await request(suite.app.getHttpServer())
      .get(`/api/sites/${randomUUID()}/cash-book`)
      .set('Authorization', `Bearer ${salesToken}`)
      .expect(404);
  });

  it('WHEN a payout from before this change is shown THEN its way is null ("not recorded")', async () => {
    const invoiceId = await creditOf30(PaymentMethod.CASH);
    const row = await suite.tenantPrisma.invoice.findFirstOrThrow({
      where: { id: invoiceId, tenant_id: suite.tenant.tenantId },
    });
    await suite.tenantPrisma.payment.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        invoice_id: invoiceId,
        site_id: suite.siteId,
        legal_entity_id: row.legal_entity_id!,
        status: PaymentStatus.SETTLED,
        method: PaymentMethod.CREDIT_REFUND,
        amount: '-5.00',
        currency: 'EUR',
        idempotency_key: `old-payout:${randomUUID()}`,
        request_hash: 'seed',
        transfer_reference: 'Alt',
      },
    });

    const res = await request(suite.app.getHttpServer())
      .get(`/api/invoices/${invoiceId}/settlement`)
      .set('Authorization', `Bearer ${suite.accountingToken}`)
      .expect(200);

    expect(res.body).toMatchObject({
      bankPayments: expect.arrayContaining([
        expect.objectContaining({
          method: 'CREDIT_REFUND',
          payoutWay: null,
        }),
      ]),
    });
  });
});

/** Case A10 of the Austrian spec: movements that are no sale go into the cash book only. */
describe('Austrian register cash movements (e2e)', () => {
  const tse = createRegisterTse();
  let suite: AccountingInvoiceSuite;
  let registerId: string;

  beforeAll(async () => {
    suite = await setupAccountingInvoiceSuite('aut4490at', 'AT', tse.configure);
    const site = await suite.tenantPrisma.site.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId, id: suite.siteId },
    });
    registerId = (
      await suite.tenantPrisma.cashRegister.create({
        data: {
          ...tseRegisterData(suite.tenant.tenantId, site),
          country: 'AT',
        },
      })
    ).id;
    await suite.tenantPrisma.legalEntity.updateMany({
      where: { tenant_id: suite.tenant.tenantId },
      data: { rksv_mode: RksvMode.REQUIRED_ACP_RKSV },
    });
  });

  afterAll(async () => {
    await deleteRegisterData(suite.prisma, suite.tenant.tenantId);
    await teardownTestApp(suite.app);
  });

  it('case A10: WHEN 400.00 are taken to the bank THEN NOT_REQUIRED in the cash book, no provider call, expected cash falls', async () => {
    const base = `/api/sites/${suite.siteId}/cash-book`;
    const transfer = (direction: string, amount: string) =>
      request(suite.app.getHttpServer())
        .post(`${base}/registers/${registerId}/transfers`)
        .set('Authorization', `Bearer ${suite.authToken}`)
        .send({
          idempotencyKey: randomUUID(),
          direction,
          counterparty: 'BANK',
          amount,
        })
        .expect(200);
    await transfer('IN', '500.00');

    const out = await transfer('OUT', '400.00');

    const stored = await suite.tenantPrisma.cashMovement.findFirstOrThrow({
      where: {
        id: (out.body as { ids: string[] }).ids[0],
        tenant_id: suite.tenant.tenantId,
      },
    });
    expect(stored.signing_state).toBe('NOT_REQUIRED');
    expect(tse.fake.calls).toHaveLength(0);
    const book = await request(suite.app.getHttpServer())
      .get(base)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .expect(200);
    expect(book.body).toMatchObject({
      registers: [{ id: registerId, expectedCash: '100.00' }],
    });
  });
});
