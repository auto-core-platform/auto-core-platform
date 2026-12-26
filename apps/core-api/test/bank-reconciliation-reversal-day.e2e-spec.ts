import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { journalEntries } from '../src/finance/payment-journal/payment-journal-entries.js';
import { loadJournalSources } from '../src/finance/payment-journal/payment-journal-queries.js';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { seedTenantLockDate } from './fiscal-lock-test-utils.js';
import { startBankApp } from './support/bank-recorded-transfer-app.js';
import type { bankFixture } from './support/bank-reconciliation-fixture.js';
import { teardownTestApp } from './test-lifecycle.js';

const DAY_MS = 86_400_000;
const daysAgo = (days: number) =>
  new Date(Date.parse(`${viennaToday()}T00:00:00.000Z`) - days * DAY_MS)
    .toISOString()
    .slice(0, 10);
const asDate = (day: string) => new Date(`${day}T00:00:00.000Z`);

// The payment lies more than a month back, so it and a reversal of today are in different months.
const PAID_ON = daysAgo(70);
const LOCKED_UNTIL = daysAgo(40);

describe('Bank matching: reversal booking day (AUT-4612, e2e)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let fixture: Awaited<ReturnType<typeof bankFixture>>;
  let admin: string;
  let tenantId: string;
  const path = (id: string) => `/api/bank-reconciliation/transactions/${id}`;

  beforeAll(async () => {
    ({ app, base, prisma, fixture, admin } = await startBankApp('aut4612'));
    tenantId = fixture.ownership.tenant_id;
  });

  afterAll(async () => teardownTestApp(app, base));
  afterEach(async () => seedTenantLockDate(prisma, tenantId, null));

  const lock = (day: string) =>
    seedTenantLockDate(prisma, tenantId, asDate(day));

  const post = (url: string, body: object) =>
    request(app.getHttpServer())
      .post(url)
      .set('Authorization', admin)
      .send(body);

  const confirm = (id: string, invoiceId: string, expectedVersion = 1) =>
    post(`${path(id)}/confirm`, { invoiceId, expectedVersion });

  const undo = (id: string, reversalDate?: string) =>
    post(`${path(id)}/undo`, { expectedVersion: 2, reversalDate });

  /** A credit of `PAID_ON`, matched to a new invoice while that day was still open. */
  async function matched(number: string) {
    const invoice = await fixture.invoice(number);
    const credit = await fixture.transfer(number);
    await prisma.bankTransaction.update({
      where: { id: credit.id },
      data: { booking_date: asDate(PAID_ON) },
    });
    await confirm(credit.id, invoice.id).expect(200);
    return { invoice, credit };
  }

  async function returnDebit(bankRef: string) {
    const statement = await prisma.bankStatementImport.findFirstOrThrow({
      where: { ...fixture.ownership },
    });
    return prisma.bankTransaction.create({
      data: {
        ...fixture.ownership,
        import_id: statement.id,
        receiving_iban: fixture.receivingIban,
        booking_date: asDate(viennaToday()),
        amount: 120,
        currency: 'EUR',
        is_credit: false,
        is_return_debit: true,
        bank_ref: bankRef,
      },
    });
  }

  const confirmReturn = (debitId: string, originalTransactionId: string) =>
    post(`${path(debitId)}/confirm-return`, {
      originalTransactionId,
      expectedVersion: 1,
    });

  const paymentsOf = (invoiceId: string) =>
    prisma.payment.findMany({
      where: { tenant_id: tenantId, invoice_id: invoiceId },
      select: { status: true, booked_on: true, reversed_on: true },
    });

  const statusOf = async (invoiceId: string) =>
    (
      await prisma.invoice.findFirstOrThrow({
        where: { ...fixture.ownership, id: invoiceId },
      })
    ).status;

  /** What the invoice was paid by the end of `day`, from the dated payment and reversal entries. */
  async function paidBy(invoiceId: string, day: string) {
    const period = { from: '2000-01-01', to: day, dateBasis: 'value' as const };
    const sources = await loadJournalSources(
      prisma,
      { tenantId, siteIds: [fixture.site.id] },
      period,
    );
    const ids = (
      await prisma.payment.findMany({
        where: { tenant_id: tenantId, invoice_id: invoiceId },
        select: { id: true },
      })
    ).map(({ id }) => id);
    return journalEntries(sources, period)
      .filter((entry) => ids.includes(entry.paymentId))
      .reduce((sum, entry) => sum + entry.amount.toNumber(), 0);
  }

  it('WHEN the bank takes a debit back after the month of the payment was locked THEN the return is accepted and the invoice is open from the day of the return', async () => {
    const { invoice, credit } = await matched('RE-4612-RETURN');
    await lock(LOCKED_UNTIL);
    const debit = await returnDebit('RET-4612-OPEN');
    const before = await paidBy(invoice.id, LOCKED_UNTIL);

    await confirmReturn(debit.id, credit.id).expect(200);

    expect(await statusOf(invoice.id)).toBe('ISSUED');
    expect(await paymentsOf(invoice.id)).toEqual([
      {
        status: 'REVERSED',
        booked_on: null,
        reversed_on: asDate(viennaToday()),
      },
    ]);
    expect([before, await paidBy(invoice.id, LOCKED_UNTIL)]).toEqual([
      120, 120,
    ]);
    expect(await paidBy(invoice.id, viennaToday())).toBe(0);
  });

  it('WHEN the month of the return is locked too THEN it is refused with BANK_PERIOD_LOCKED and nothing changes', async () => {
    const { invoice, credit } = await matched('RE-4612-BOTH');
    const debit = await returnDebit('RET-4612-LOCKED');
    await lock(viennaToday());

    const res = await confirmReturn(debit.id, credit.id).expect(422);

    expect(res.body).toMatchObject({
      code: 'BANK_PERIOD_LOCKED',
      lockDay: viennaToday(),
    });
    expect(await statusOf(invoice.id)).toBe('PAID');
  });

  it('WHEN a wrong match of a locked month is corrected to another invoice THEN both steps are booked on the day of the correction', async () => {
    const { invoice: wrong, credit } = await matched('RE-4612-WRONG');
    const right = await fixture.invoice('RE-4612-RIGHT');
    await lock(LOCKED_UNTIL);
    const day = daysAgo(3);

    await undo(credit.id, day).expect(200);
    await confirm(credit.id, right.id, 3).expect(200);

    expect(await paymentsOf(wrong.id)).toEqual([
      { status: 'REVERSED', booked_on: null, reversed_on: asDate(day) },
    ]);
    expect(await paymentsOf(right.id)).toEqual([
      { status: 'SETTLED', booked_on: asDate(day), reversed_on: null },
    ]);
    expect([
      await paidBy(wrong.id, LOCKED_UNTIL),
      await paidBy(right.id, LOCKED_UNTIL),
      await paidBy(right.id, day),
    ]).toEqual([120, 0, 120]);
    const line = await prisma.bankTransaction.findFirstOrThrow({
      where: { ...fixture.ownership, id: credit.id },
    });
    expect(line.booking_date).toEqual(asDate(PAID_ON));
  });

  it('WHEN the month of the payment is open THEN the reversal stores today and a new match keeps the statement day', async () => {
    const { invoice, credit } = await matched('RE-4612-OPEN');

    await undo(credit.id).expect(200);
    await confirm(credit.id, invoice.id, 3).expect(200);

    expect(await paymentsOf(invoice.id)).toEqual(
      expect.arrayContaining([
        {
          status: 'REVERSED',
          booked_on: null,
          reversed_on: asDate(viennaToday()),
        },
        { status: 'SETTLED', booked_on: null, reversed_on: null },
      ]),
    );
  });

  it.each([
    ['locked', LOCKED_UNTIL, 422, 'BANK_PERIOD_LOCKED'],
    ['before the payment', daysAgo(71), 400, 'REVERSAL_DATE_INVALID'],
    ['in the future', daysAgo(-2), 400, 'REVERSAL_DATE_INVALID'],
  ])(
    'WHEN the entered reversal day is %s THEN the undo is refused and the invoice stays paid',
    async (label, reversalDate, status, code) => {
      const { invoice, credit } = await matched(`RE-4612-DAY-${label}`);
      await lock(LOCKED_UNTIL);

      const res = await undo(credit.id, reversalDate).expect(status);

      expect(res.body.code).toBe(code);
      expect(await statusOf(invoice.id)).toBe('PAID');
    },
  );

  it('WHEN two users reverse the same match at the same time THEN there is one reversal', async () => {
    const { invoice, credit } = await matched('RE-4612-RACE');

    const results = await Promise.all([undo(credit.id), undo(credit.id)]);

    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(await paymentsOf(invoice.id)).toHaveLength(1);
    expect(
      await prisma.auditLog.count({
        where: {
          tenant_id: tenantId,
          entity_type: 'BankTransaction',
          entity_id: credit.id,
          after: { path: ['event'], equals: 'bank_reconciliation.undo' },
        },
      }),
    ).toBe(1);
  });
});
