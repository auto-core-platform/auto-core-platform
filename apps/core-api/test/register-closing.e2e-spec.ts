import { randomUUID } from 'node:crypto';
import { CashMovementState, RksvMode, TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { RegisterRecoveryService } from '../src/cash-register/payment/register-recovery.service.js';
import { RequestContextService } from '../src/common/services/request-context.service.js';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import {
  setupAccountingInvoiceSuite,
  type AccountingInvoiceSuite,
} from './helpers/accounting-invoice-suite.js';
import {
  createRegisterTse,
  deleteRegisterData,
  tseRegisterData,
} from './helpers/register-payment-fixtures.js';
import { createRoleBearer } from './helpers/role-session.js';
import { normalizePdfText, readPdfText } from './pdf-text-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

type Report = {
  expectedCash: string;
  openingCash: string;
  totals: Record<string, unknown>;
  openPayments: { id: string; own: boolean }[];
  openDayBefore: string | null;
};

type Closing = {
  id: string;
  number: number;
  openingCash: string;
  expectedCash: string;
  countedCash: string;
  difference: string;
  secondPerson: string;
  approvalId: string | null;
  terminalDifference: string | null;
  terminalOpen: boolean;
  totals: { unsignedCount: number; cash: string; card: string };
};

const yesterday = () => {
  const day = new Date(`${viennaToday()}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() - 1);
  return day.toISOString().slice(0, 10);
};

/** AUT-4491: count the till and close the day (spec acceptance cases). */
describe('Register closing (e2e)', () => {
  const tse = createRegisterTse();
  let suite: AccountingInvoiceSuite;
  let salesToken: string;
  let techToken: string;
  let site: { id: string; legal_entity_id: string };
  let registers = 0;

  beforeAll(async () => {
    suite = await setupAccountingInvoiceSuite('aut4491', 'DE', (builder) =>
      tse.configure(builder),
    );
    site = await suite.tenantPrisma.site.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId, id: suite.siteId },
    });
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
  });

  afterAll(async () => {
    await deleteRegisterData(suite.prisma, suite.tenant.tenantId);
    await teardownTestApp(suite.app);
  });

  const tenantWhere = () => ({ tenant_id: suite.tenant.tenantId });
  const server = () => request(suite.app.getHttpServer());

  const post = (path: string, body: object, token = suite.authToken) =>
    server()
      .post(`/api/sites/${suite.siteId}${path}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const get = (path: string, token = suite.authToken) =>
    server()
      .get(`/api/sites/${suite.siteId}${path}`)
      .set('Authorization', `Bearer ${token}`);

  const newRegister = async () =>
    (
      await suite.tenantPrisma.cashRegister.create({
        data: tseRegisterData(
          suite.tenant.tenantId,
          site,
          `Kasse ${++registers}`,
        ),
      })
    ).id;

  const transfer = (
    register: string,
    direction: 'IN' | 'OUT',
    amount: string,
    token?: string,
  ) =>
    post(
      `/cash-book/registers/${register}/transfers`,
      {
        idempotencyKey: randomUUID(),
        direction,
        counterparty: 'BANK',
        amount,
      },
      token,
    );

  const openPayment = (register: string, invoiceId: string, token?: string) =>
    post(
      `/register-payments/registers/${register}`,
      { idempotencyKey: randomUUID(), invoiceIds: [invoiceId] },
      token,
    );

  /** Two hours of labor at 19 %: 50 makes 119.00. */
  const invoice = async (unitPrice = 50) =>
    (await suite.createInvoice(true, unitPrice)).id;

  async function pay(
    register: string,
    amount: string,
    kind: 'CASH' | 'CARD' = 'CASH',
    extra: object = {},
  ) {
    const invoiceId = await invoice();
    const opened = await openPayment(register, invoiceId).expect(200);
    const { id } = opened.body as { id: string };
    await post(`/register-payments/${id}/pay`, {
      lines: [{ invoiceId, amount }],
      cashAmount: kind === 'CASH' ? amount : '0.00',
      cardAmount: kind === 'CARD' ? amount : '0.00',
      ...extra,
    }).expect(200);
    return { id, invoiceId };
  }

  const report = async (register: string) =>
    (await get(`/cash-book/registers/${register}/report`).expect(200))
      .body as Report;

  const count = (register: string, token?: string) =>
    post(`/cash-book/registers/${register}/count`, {}, token);

  const submit = (
    register: string,
    body: { expected: string; counted: string } & Record<string, unknown>,
    token?: string,
  ) =>
    post(
      `/cash-book/registers/${register}/closings`,
      { idempotencyKey: randomUUID(), ...body },
      token,
    );

  /** Starts the count and closes with what the till should hold, unless told otherwise. */
  async function close(
    register: string,
    body: { counted?: string } & Record<string, unknown> = {},
    token?: string,
  ): Promise<Closing> {
    const started = await count(register, token).expect(200);
    const { expectedCash } = started.body as Report;
    const res = await submit(
      register,
      { expected: expectedCash, counted: expectedCash, ...body },
      token,
    ).expect(200);
    return res.body as Closing;
  }

  const movements = (register: string) =>
    suite.tenantPrisma.cashMovement.findMany({
      where: { ...tenantWhere(), register_id: register },
      orderBy: { number: 'asc' },
      include: { lines: true, tenders: true },
    });

  const paymentsOf = async (invoiceId: string) =>
    (
      await suite.tenantPrisma.payment.findMany({
        where: { ...tenantWhere(), invoice_id: invoiceId },
      })
    )
      .map((row) => `${row.method} ${row.amount.toFixed(2)} ${row.status}`)
      .sort();

  const invoiceStatus = async (id: string) =>
    (
      await suite.tenantPrisma.invoice.findFirstOrThrow({
        where: { ...tenantWhere(), id },
      })
    ).status;

  const myCashItems = async (token = suite.authToken) =>
    (
      (
        await server()
          .get('/api/tasks/mine')
          .set('Authorization', `Bearer ${token}`)
          .expect(200)
      ).body as { cash_items: { id: string; kind: string }[] }
    ).cash_items;

  it('case 12: WHEN 298.00 are counted against 300.00 THEN the difference needs a note, is booked in the period and the next day opens with 298.00', async () => {
    const register = await newRegister();
    await transfer(register, 'IN', '200.00').expect(200);
    for (const amount of ['119.00', '119.00', '119.00', '119.00', '24.00']) {
      await pay(register, amount);
    }
    await transfer(register, 'OUT', '400.00').expect(200);
    await count(register).expect(200);

    const refused = await submit(register, {
      expected: '300.00',
      counted: '298.00',
    }).expect(422);
    expect(refused.body.code).toBe('REGISTER_CLOSING_NOTE_REQUIRED');
    const closed = await submit(register, {
      expected: '300.00',
      counted: '298.00',
      note: 'Zwei Euro fehlen',
    }).expect(200);

    expect(closed.body).toMatchObject({
      number: 1,
      openingCash: '0.00',
      expectedCash: '300.00',
      countedCash: '298.00',
      difference: '-2.00',
      totals: { cash: '298.00', unsignedCount: 0 },
    });
    const rows = await movements(register);
    expect(rows.at(-1)).toMatchObject({
      closing_id: (closed.body as Closing).id,
      reason: 'Zwei Euro fehlen',
      lines: [expect.objectContaining({ business_case: 'DIFFERENZ_SOLL_IST' })],
    });
    expect(rows.every((row) => row.closing_id !== null)).toBe(true);
    expect(await report(register)).toMatchObject({
      openingCash: '298.00',
      expectedCash: '298.00',
    });
  });

  it('WHEN 500.00 by card were booked as cash and the day is closed with -500.00 THEN one correction the next day leaves both days right', async () => {
    const register = await newRegister();
    await transfer(register, 'IN', '200.00').expect(200);
    const invoiceId = await invoice(250);
    const opened = await openPayment(register, invoiceId).expect(200);
    const movementId = (opened.body as { id: string }).id;
    await post(`/register-payments/${movementId}/pay`, {
      lines: [{ invoiceId, amount: '500.00' }],
      cashAmount: '500.00',
      cardAmount: '0.00',
    }).expect(200);
    const first = await close(register, {
      counted: '200.00',
      note: 'Geld fehlt',
      terminalTotal: '500.00',
      terminalNote: 'Kartenzahlung fehlt',
    });
    expect(first).toMatchObject({
      difference: '-500.00',
      terminalDifference: '500.00',
      terminalOpen: true,
    });

    // The plain counter entry would take the till below 0.00.
    const plain = await post(`/register-payments/${movementId}/correct`, {
      idempotencyKey: randomUUID(),
      reason: 'Karte statt bar',
    }).expect(422);
    expect(plain.body.code).toBe('CASH_BELOW_ZERO');
    const body = {
      idempotencyKey: randomUUID(),
      kind: 'CARD',
      reason: 'Karte statt bar',
    };
    const fixed = await post(
      `/cash-book/movements/${movementId}/payment-method`,
      body,
    ).expect(200);
    const again = await post(
      `/cash-book/movements/${movementId}/payment-method`,
      body,
    ).expect(200);

    expect((fixed.body as { ids: string[] }).ids).toHaveLength(3);
    expect(again.body).toEqual(fixed.body);
    expect((await report(register)).expectedCash).toBe('200.00');
    expect(await paymentsOf(invoiceId)).toEqual([
      'CARD 500.00 SETTLED',
      'CASH 500.00 REVERSED',
    ]);
    // 500.00 of 595.00: still partly open, as before the correction.
    expect(await invoiceStatus(invoiceId)).toBe('ISSUED');
    const next = await close(register);
    // The card money was on the terminal report of the first day, not of this one.
    expect(next).toMatchObject({
      number: 2,
      difference: '0.00',
      terminalDifference: null,
    });
    const days = await get(`/cash-book/registers/${register}/closings`).expect(
      200,
    );
    expect(
      (days.body as { data: Closing[] }).data.map((row) => [
        row.difference,
        row.terminalOpen,
      ]),
    ).toEqual([
      ['0.00', false],
      ['-500.00', false],
    ]);
  });

  it('WHEN a fully paid card payment was really cash THEN the invoice stays paid and the till holds it', async () => {
    const register = await newRegister();
    const taken = await pay(register, '119.00', 'CARD');
    await close(register, { terminalTotal: '119.00' });

    await post(`/cash-book/movements/${taken.id}/payment-method`, {
      idempotencyKey: randomUUID(),
      kind: 'CASH',
      reason: 'Bar statt Karte',
    }).expect(200);

    expect(await invoiceStatus(taken.invoiceId)).toBe('PAID');
    expect(await paymentsOf(taken.invoiceId)).toEqual([
      'CARD 119.00 REVERSED',
      'CASH 119.00 SETTLED',
    ]);
    expect((await report(register)).expectedCash).toBe('119.00');
  });

  it('WHEN a difference above the limit has no second person THEN the day closes, payments go on and the confirmation stays open', async () => {
    const register = await newRegister();
    await transfer(register, 'IN', '100.00').expect(200);

    const closed = await close(
      register,
      { counted: '80.00', note: 'Fehlbetrag' },
      salesToken,
    );

    expect(closed).toMatchObject({
      difference: '-20.00',
      secondPerson: 'OPEN',
    });
    await pay(register, '10.00');
    expect(await myCashItems()).toContainEqual(
      expect.objectContaining({ id: closed.id, kind: 'SECOND_PERSON' }),
    );
    expect(await myCashItems(salesToken)).toEqual(
      expect.not.arrayContaining([
        expect.objectContaining({ kind: 'SECOND_PERSON' }),
      ]),
    );
    await post(
      `/cash-registers/${register}/approvals/${closed.approvalId}/confirm`,
      {},
    ).expect(200);
    expect(await myCashItems()).toEqual(
      expect.not.arrayContaining([expect.objectContaining({ id: closed.id })]),
    );
  });

  it('WHEN the terminal reports 480.00 for 500.00 card payments THEN -20.00 with note is on the report, expected cash is unchanged and it stays open until explained', async () => {
    const register = await newRegister();
    await transfer(register, 'IN', '50.00').expect(200);
    const invoiceId = await invoice(250);
    const opened = await openPayment(register, invoiceId).expect(200);
    await post(`/register-payments/${(opened.body as { id: string }).id}/pay`, {
      lines: [{ invoiceId, amount: '500.00' }],
      cashAmount: '0.00',
      cardAmount: '500.00',
    }).expect(200);
    await count(register).expect(200);
    const missing = await submit(register, {
      expected: '50.00',
      counted: '50.00',
    }).expect(422);
    expect(missing.body.code).toBe('REGISTER_CLOSING_TERMINAL_REQUIRED');

    const res = await submit(register, {
      expected: '50.00',
      counted: '50.00',
      terminalTotal: '480.00',
      terminalNote: 'Ein Beleg fehlt',
    }).expect(200);
    const closed = res.body as Closing;

    expect(closed).toMatchObject({
      terminalDifference: '-20.00',
      terminalOpen: true,
      expectedCash: '50.00',
      difference: '0.00',
    });
    // No movement for the terminal: the change money and the payment only.
    expect(await movements(register)).toHaveLength(2);
    const pdf = await get(
      `/cash-book/registers/${register}/closings/${closed.id}/pdf`,
    ).expect(200);
    const text = normalizePdfText((await readPdfText(pdf.body as Buffer)).text);
    expect(text).toContain('Kassenabschluss Nr. 1');
    expect(text).toContain('Ein Beleg fehlt');
    expect(await myCashItems()).toContainEqual(
      expect.objectContaining({ id: closed.id, kind: 'TERMINAL_DIFFERENCE' }),
    );

    const explained = await post(
      `/cash-book/registers/${register}/closings/${closed.id}/terminal-explanation`,
      { note: 'Beleg gefunden' },
    ).expect(200);
    expect((explained.body as Closing).terminalOpen).toBe(false);
  });

  it('WHEN the till is being counted THEN no payment or movement slips in, and a changed till is refused', async () => {
    const register = await newRegister();
    await transfer(register, 'IN', '100.00').expect(200);
    const invoiceId = await invoice();
    const draft = (await openPayment(register, invoiceId).expect(200)).body as {
      id: string;
    };
    const started = (await count(register).expect(200)).body as Report;
    expect(started.openPayments).toEqual([
      expect.objectContaining({ id: draft.id, own: true }),
    ]);

    const movement = await transfer(register, 'IN', '1.00').expect(409);
    const payment = await post(`/register-payments/${draft.id}/pay`, {
      lines: [{ invoiceId, amount: '119.00' }],
      cashAmount: '119.00',
      cardAmount: '0.00',
    }).expect(409);
    const second = await count(register, salesToken).expect(409);
    const open = await submit(register, {
      expected: '100.00',
      counted: '100.00',
    }).expect(409);
    await post(`/register-payments/${draft.id}/cancel`, {}).expect(200);
    const stale = await submit(register, {
      expected: '99.00',
      counted: '99.00',
    }).expect(409);

    expect(
      [movement, payment, second, open, stale].map((res) => res.body.code),
    ).toEqual([
      'REGISTER_CLOSING_IN_PROGRESS',
      'REGISTER_CLOSING_IN_PROGRESS',
      'REGISTER_CLOSING_IN_PROGRESS',
      'REGISTER_CLOSING_OPEN_PAYMENTS',
      'REGISTER_CLOSING_CHANGED',
    ]);
    await post(`/cash-book/registers/${register}/count/cancel`, {}).expect(204);
    await transfer(register, 'IN', '1.00').expect(200);
    const late = await submit(register, {
      expected: '101.00',
      counted: '101.00',
    }).expect(409);
    expect(late.body.code).toBe('REGISTER_CLOSING_NOT_STARTED');
  });

  it('WHEN two users close at the same time THEN the numbers have no gap and no duplicate, and two registers close independently', async () => {
    const [first, second] = [await newRegister(), await newRegister()];
    await transfer(first, 'IN', '10.00').expect(200);
    await transfer(second, 'IN', '20.00').expect(200);
    await count(first).expect(200);
    const body = { expected: '10.00', counted: '10.00' };
    const results = await Promise.all([
      submit(first, body),
      submit(first, body),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);

    await count(second).expect(200);
    await transfer(first, 'IN', '5.00').expect(200);
    const other = await close(first);
    const independent = await submit(second, {
      expected: '20.00',
      counted: '20.00',
    }).expect(200);

    expect(other.number).toBe(2);
    expect((independent.body as Closing).number).toBe(1);
    const stored = await suite.tenantPrisma.cashClosing.findMany({
      where: { ...tenantWhere(), register_id: first },
      orderBy: { number: 'asc' },
    });
    expect(stored.map((row) => row.number)).toEqual([1, 2]);
  });

  it('cases 13 and 24: WHEN a closed payment is corrected and a paper receipt of that day is entered later THEN both belong to the new period and the closed day is unchanged', async () => {
    const register = await newRegister();
    const taken = await pay(register, '100.00');
    const first = await close(register);
    const paperTime = new Date(Date.now() - 60_000).toISOString();

    // The till was emptied into the bank; the correction needs the money back first.
    await transfer(register, 'OUT', '100.00').expect(200);
    await post(`/register-payments/${taken.id}/correct`, {
      idempotencyKey: randomUUID(),
      reason: 'Falsche Rechnung',
    }).expect(422);
    await transfer(register, 'IN', '100.00').expect(200);
    expect(first.countedCash).toBe('100.00');
    const corrected = await post(`/register-payments/${taken.id}/correct`, {
      idempotencyKey: randomUUID(),
      reason: 'Falsche Rechnung',
    }).expect(200);
    const twice = await post(`/register-payments/${taken.id}/correct`, {
      idempotencyKey: randomUUID(),
      reason: 'Noch einmal',
    }).expect(409);
    const late = await pay(register, '20.00', 'CASH', {
      lateEntry: {
        paperNumber: 'P-17',
        paperTime,
        outageStart: paperTime,
        outageEnd: new Date().toISOString(),
        reason: 'Internet weg',
      },
    });

    expect((corrected.body as { cash: string }).cash).toBe('-100.00');
    expect(twice.body.code).toBe('REGISTER_PAYMENT_ALREADY_CORRECTED');
    expect(await invoiceStatus(taken.invoiceId)).not.toBe('PAID');
    const rows = await movements(register);
    expect(rows.find((row) => row.id === late.id)).toMatchObject({
      original_receipt_number: 'P-17',
      closing_id: null,
      signing_state: CashMovementState.SIGNED,
    });
    const days = await suite.tenantPrisma.cashClosing.findMany({
      where: { ...tenantWhere(), register_id: register },
    });
    expect(days.map((row) => row.counted_cash.toFixed(2))).toEqual(['100.00']);
  });

  it('case 27: WHEN the TSE fails after the start THEN the day closes with one unsigned movement and the open transaction is cancelled later', async () => {
    const register = await newRegister();
    const invoiceId = await invoice();
    const { id } = (await openPayment(register, invoiceId).expect(200))
      .body as {
      id: string;
    };
    tse.network.down = true;
    try {
      await post(`/register-payments/${id}/pay`, {
        lines: [{ invoiceId, amount: '119.00' }],
        cashAmount: '119.00',
        cardAmount: '0.00',
      }).expect(200);
    } finally {
      tse.network.down = false;
    }

    const closed = await close(register);
    await suite.app
      .get(RequestContextService)
      .runAsWorker(
        suite.tenant.tenantId,
        () =>
          suite.app
            .get(RegisterRecoveryService)
            .runTenant(suite.tenant.tenantId),
        { workerId: 'e2e' },
      );

    expect(closed.totals.unsignedCount).toBe(1);
    const [stored] = await movements(register);
    expect(stored).toMatchObject({
      signing_state: CashMovementState.UNSIGNED_TSE_FAILURE,
      closing_id: closed.id,
      late_answer: { state: 'CANCELLED' },
    });
    // The next day can start: nothing of the closed one is left open.
    await pay(register, '10.00');
  });

  /** A booked movement of yesterday, as the triggers allow it: draft, lines, then booked. */
  async function yesterdaysMovement(register: string) {
    const scope = { ...tenantWhere(), site_id: suite.siteId };
    const owner = await suite.tenantPrisma.cashMovement.findFirstOrThrow({
      where: tenantWhere(),
      select: { user_id: true },
    });
    const draft = await suite.tenantPrisma.cashMovement.create({
      data: {
        ...scope,
        register_id: register,
        country: 'DE',
        number: 1,
        user_id: owner.user_id,
        started_at: new Date(Date.now() - 24 * 60 * 60_000),
        idempotency_key: randomUUID(),
      },
    });
    await suite.tenantPrisma.cashMovementLine.create({
      data: {
        ...scope,
        movement_id: draft.id,
        business_case: 'GELDTRANSIT',
        vat_key: 5,
        amount: 5,
      },
    });
    await suite.tenantPrisma.cashMovementTender.create({
      data: { ...scope, movement_id: draft.id, kind: 'CASH', amount: 5 },
    });
    for (const signing_state of ['PENDING', 'SIGNED'] as const) {
      await suite.tenantPrisma.cashMovement.update({
        where: { id: draft.id, ...tenantWhere() },
        data: { signing_state },
      });
    }
  }

  it('WHEN an earlier day is not closed THEN the first payment and a lock date for it are refused until it is closed', async () => {
    const register = await newRegister();
    await yesterdaysMovement(register);
    const invoiceId = await invoice();
    const lock = () =>
      server()
        .patch('/api/finance/settings/lock-date')
        .set('Authorization', `Bearer ${suite.authToken}`)
        .send({ lock_date: yesterday() });

    const payment = await openPayment(register, invoiceId).expect(422);
    const locked = await lock().expect(422);

    expect([payment.body.code, locked.body.code]).toEqual([
      'REGISTER_CLOSING_REQUIRED',
      'REGISTER_DAYS_NOT_CLOSED',
    ]);
    expect((await report(register)).openDayBefore).not.toBeNull();
    await close(register);
    await lock().expect(200);
    await openPayment(register, invoiceId).expect(200);
  });

  it('WHEN writing the closing fails after the difference was booked THEN the retry closes the day with the original figures', async () => {
    const register = await newRegister();
    await transfer(register, 'IN', '300.00').expect(200);
    await count(register).expect(200);
    const body = { expected: '300.00', counted: '298.00', note: 'Wechselgeld' };
    const sql = (statement: string) =>
      suite.prisma.$executeRawUnsafe(statement);
    await sql(`CREATE FUNCTION aut4491_fail() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'aut4491'; END $$`);
    await sql(`CREATE TRIGGER aut4491_fail BEFORE INSERT ON cash_closings FOR EACH ROW
      WHEN (NEW.register_id = '${register}') EXECUTE FUNCTION aut4491_fail()`);
    try {
      const failed = await submit(register, body);
      expect(failed.status).toBeGreaterThanOrEqual(500);
    } finally {
      await sql('DROP TRIGGER aut4491_fail ON cash_closings');
      await sql('DROP FUNCTION aut4491_fail()');
    }

    // The same body no longer fits; the till already holds the difference.
    await count(register).expect(200);
    const stale = await submit(register, body).expect(409);
    const closed = await close(register);

    expect(stale.body.code).toBe('REGISTER_CLOSING_CHANGED');
    expect(closed).toMatchObject({
      expectedCash: '300.00',
      countedCash: '298.00',
      difference: '-2.00',
      differenceNote: 'Wechselgeld',
      secondPerson: 'NOT_NEEDED',
    });
    expect(await movements(register)).toHaveLength(2);
  });

  it('WHEN the intermediate report is printed THEN the PDF shows the till', async () => {
    const register = await newRegister();
    await transfer(register, 'IN', '12.00').expect(200);

    const pdf = await get(`/cash-book/registers/${register}/report/pdf`)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);

    const { text } = await readPdfText(pdf.body as Buffer);
    expect(normalizePdfText(text)).toContain('Zwischenbericht');
    expect(normalizePdfText(text)).toContain('12,00');
  });

  it('WHEN a card payment of 10,000 or more is turned into cash THEN invoices and old documents need the money laundering confirmation', async () => {
    const register = await newRegister();
    await transfer(register, 'IN', '1.00').expect(200);
    const invoiceId = await invoice(5000);
    const opened = await openPayment(register, invoiceId).expect(200);
    const { id } = opened.body as { id: string };
    await post(`/register-payments/${id}/pay`, {
      lines: [{ invoiceId, amount: '11900.00' }],
      cashAmount: '0.00',
      cardAmount: '11900.00',
    }).expect(200);
    const old = await post(`/cash-book/registers/${register}/old-payments`, {
      idempotencyKey: randomUUID(),
      customerName: 'Muster GmbH',
      tender: 'CARD',
      documents: [
        { number: 'ALT-4491', date: yesterday(), amount: '10000.00' },
      ],
    }).expect(200);
    const [oldId] = (old.body as { ids: string[] }).ids;

    for (const movementId of [id, oldId]) {
      const fix = (extra: object = {}) =>
        post(`/cash-book/movements/${movementId}/payment-method`, {
          idempotencyKey: randomUUID(),
          kind: 'CASH',
          reason: 'War bar',
          ...extra,
        });
      const refused = await fix();
      expect(refused.body.code).toBe('CASH_AML_CONFIRMATION_REQUIRED');
      await fix({ amlConfirmed: true }).expect(200);
    }
  });

  it('WHEN a technician asks for the report, the count or the closing THEN each is forbidden', async () => {
    const register = await newRegister();
    const base = `/cash-book/registers/${register}`;

    await get(`${base}/report`, techToken).expect(403);
    await get(`${base}/report/pdf`, techToken).expect(403);
    await get(`${base}/closings`, techToken).expect(403);
    await get(`${base}/closings/${randomUUID()}/pdf`, techToken).expect(403);
    await post(
      `${base}/closings/${randomUUID()}/terminal-explanation`,
      { note: 'x' },
      techToken,
    ).expect(403);
    await count(register, techToken).expect(403);
    await post(`${base}/count/cancel`, {}, techToken).expect(403);
    await submit(
      register,
      { expected: '0.00', counted: '0.00' },
      techToken,
    ).expect(403);
    await post(
      `/cash-book/movements/${randomUUID()}/payment-method`,
      { idempotencyKey: randomUUID(), kind: 'CARD', reason: 'x' },
      techToken,
    ).expect(403);
  });
});
