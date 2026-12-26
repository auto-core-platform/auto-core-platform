import request from 'supertest';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import { seedTenantLockDate } from './fiscal-lock-test-utils.js';
import {
  setupAccountingInvoiceSuite,
  type AccountingInvoiceSuite,
} from './helpers/accounting-invoice-suite.js';
import { createRoleBearer } from './helpers/role-session.js';
import { bankFixture } from './support/bank-reconciliation-fixture.js';
import { teardownTestApp } from './test-lifecycle.js';

/** Net unit price for 2,565.12 gross: 2 × at 20 % (AT), 19 % (DE); the customer pays 2 % less. */
const UNIT_PRICE = { AT: 1068.8, DE: 1077.78 } as const;
const PAID = 2513.82;

type BankSuite = {
  suite: AccountingInvoiceSuite;
  bank: Awaited<ReturnType<typeof bankFixture>>;
  unitPrice: number;
};

function caseApi(context: () => BankSuite) {
  const api = (method: 'get' | 'post' | 'patch', url: string, token?: string) =>
    request(context().suite.app.getHttpServer())
      [method](`/api${url}`)
      .set('Authorization', `Bearer ${token ?? context().suite.authToken}`);

  async function openCase(amount = PAID) {
    const invoice = await context().suite.createInvoice(
      true,
      context().unitPrice,
    );
    const number = (
      await context().suite.tenantPrisma.invoice.findFirstOrThrow({
        where: { id: invoice.id, tenant_id: context().suite.tenant.tenantId },
      })
    ).invoice_number!;
    const transfer = await context().bank.transfer(
      `${number} abzgl. 2% Skonto`,
      amount,
    );
    return { invoice, number, transfer };
  }

  const confirm = (id: string, body: object, token?: string) =>
    api('post', `/bank-reconciliation/transactions/${id}/confirm`, token).send({
      expectedVersion: 1,
      ...body,
    });

  const undo = (id: string, reversalDate?: string) =>
    api('post', `/bank-reconciliation/transactions/${id}/undo`).send({
      expectedVersion: 2,
      reversalDate,
    });

  const settlement = async (invoiceId: string) =>
    (await api('get', `/invoices/${invoiceId}/settlement`).expect(200)).body;

  const invoiceRow = (id: string) =>
    context().suite.tenantPrisma.invoice.findFirstOrThrow({
      where: { id, tenant_id: context().suite.tenant.tenantId },
      select: { status: true },
    });

  return { api, openCase, confirm, undo, settlement, invoiceRow };
}

/** One app with bank reconciliation switched on per describe; `context` is filled before the tests run. */
function useBankSuite(label: string, countryIso: 'AT' | 'DE' = 'AT') {
  const context = { unitPrice: UNIT_PRICE[countryIso] } as BankSuite;
  beforeAll(async () => {
    context.suite = await setupAccountingInvoiceSuite(label, countryIso);
    const { tenantPrisma, tenant } = context.suite;
    context.bank = await bankFixture(tenantPrisma, tenant.tenantId);
    await context.bank.enable(true);
  });
  afterAll(async () =>
    teardownTestApp(context.suite.app, context.suite.prisma),
  );
  return { context, ...caseApi(() => context) };
}

describe('Bank reconciliation write-off (AUT-2915, e2e)', () => {
  const { context, api, openCase, confirm, undo, settlement, invoiceRow } =
    useBankSuite('bank-write-off');
  let tech: string;

  beforeAll(async () => {
    const { app, prisma, tenant, siteId } = context.suite;
    tech = await createRoleBearer(app, prisma, tenant, siteId, 'TECH');
  });

  const openItems = async (): Promise<string> =>
    JSON.stringify(
      (await api('get', '/finance/receivables?limit=100').expect(200)).body,
    );

  it('keeps the rest open unless a write-off is chosen', async () => {
    const { invoice, number, transfer } = await openCase();

    const suggestions = await api(
      'get',
      `/bank-reconciliation/transactions/${transfer.id}/suggestions`,
    ).expect(200);
    expect(suggestions.body.data[0]).toMatchObject({
      invoiceId: invoice.id,
      remainingInvoiceAmount: '51.30',
      writeOffLimits: { smallAmount: '5.00', skontoAmount: '76.95' },
    });

    await confirm(transfer.id, { invoiceId: invoice.id }).expect(200);

    expect((await settlement(invoice.id)).outstanding).toBe('51.30');
    expect(await openItems()).toContain(number);
  });

  it('writes off Skonto in the same step: paid, not open, history with person, reason and VAT', async () => {
    const { invoice, number, transfer } = await openCase();

    await confirm(transfer.id, {
      invoiceId: invoice.id,
      writeOff: 'SKONTO',
    }).expect(200);

    expect((await invoiceRow(invoice.id)).status).toBe('PAID');
    expect(await openItems()).not.toContain(number);
    const history = await settlement(invoice.id);
    expect(history.outstanding).toBe('0.00');
    expect(history.invoiceCredit).toBe('0.00');
    expect(history.bankPayments[0].writeOff).toMatchObject({
      reason: 'SKONTO',
      amount: '51.30',
      net: '42.75',
      tax: '8.55',
      createdByName: expect.any(String),
      issuerName: expect.any(String),
      reversed: false,
    });
  });

  it('refuses a rest above the limit, or with transfer money left, and books nothing', async () => {
    const { invoice, transfer } = await openCase();
    const tooHigh = await confirm(transfer.id, {
      invoiceId: invoice.id,
      writeOff: 'SMALL_AMOUNT',
    }).expect(409);
    expect(tooHigh.body.code).toBe('BANK_WRITE_OFF_LIMIT_EXCEEDED');

    const leftOver = await confirm(transfer.id, {
      allocations: [
        { invoiceId: invoice.id, amount: '2500.00', writeOff: 'SKONTO' },
      ],
    }).expect(409);
    expect(leftOver.body.code).toBe('BANK_WRITE_OFF_NOT_POSSIBLE');

    expect((await invoiceRow(invoice.id)).status).toBe('ISSUED');
    expect((await settlement(invoice.id)).outstanding).toBe('2565.12');
  });

  it('applies the configured limits', async () => {
    const { invoice, transfer } = await openCase();
    await api('patch', '/finance/settings')
      .send({ write_off_skonto_percent_limit: 1 })
      .expect(200);
    try {
      const refused = await confirm(transfer.id, {
        invoiceId: invoice.id,
        writeOff: 'SKONTO',
      }).expect(409);
      expect(refused.body.code).toBe('BANK_WRITE_OFF_LIMIT_EXCEEDED');
    } finally {
      await api('patch', '/finance/settings')
        .send({ write_off_skonto_percent_limit: 3 })
        .expect(200);
    }
  });

  it('keeps a role without bank rights out (403)', async () => {
    const { invoice, transfer } = await openCase();
    await confirm(
      transfer.id,
      { invoiceId: invoice.id, writeOff: 'SKONTO' },
      tech,
    ).expect(403);
    await api('patch', '/finance/settings', tech)
      .send({ write_off_small_amount_limit: 50 })
      .expect(403);
  });

  it('blocks a full credit note while a part is written off', async () => {
    const { invoice, transfer } = await openCase();
    await confirm(transfer.id, {
      invoiceId: invoice.id,
      writeOff: 'SKONTO',
    }).expect(200);
    const draft = await api('post', `/invoices/${invoice.id}/credit-notes`)
      .send({ date: viennaToday(), mode: 'FULL', reason: 'Rückgabe' })
      .expect(201);
    const refused = await api('post', `/credit-notes/${draft.body.id}/finalize`)
      .send({
        expectedVersion: draft.body.version,
        idempotencyKey: `write-off-credit-${draft.body.id}`,
      })
      .expect(409);
    expect(refused.body.code).toBe('CREDIT_LIMIT_EXCEEDED');
  });
});

describe('Bank reconciliation write-off in the accounting export (AUT-2915, e2e)', () => {
  const { context, api, openCase, confirm, undo, settlement, invoiceRow } =
    useBankSuite('bank-write-off-de', 'DE');

  beforeAll(async () => {
    const { tenantPrisma, tenant } = context.suite;
    await tenantPrisma.legalEntityAccountingProfile.updateMany({
      where: { tenant_id: tenant.tenantId },
      // AUT-4531: the payments are booked from the bank statement, so the file carries the write-offs only.
      data: {
        is_enabled: true,
        serializer_params: { customerPaymentSource: 'BANK_STATEMENT' },
      },
    });
  });

  async function exportCsv(day: string): Promise<string> {
    const range = {
      legalEntityId: context.bank.ownership.legal_entity_id,
      dateFrom: day,
      dateTo: day,
    };
    const preview = await api('post', '/finance/accounting-exports/preview')
      .send(range)
      .expect(200);
    expect(preview.body.blockers).toEqual([]);
    const run = await api('post', '/finance/accounting-exports')
      .send({
        ...range,
        previewHash: preview.body.previewHash,
        profileVersion: preview.body.profileVersion,
        idempotencyKey: `write-off-${preview.body.previewHash}-${Date.now()}`,
        acknowledgeOverlap: true,
      })
      .expect(201);
    const file = await api(
      'get',
      `/finance/accounting-exports/${run.body.id}/download`,
    )
      .responseType('blob')
      .expect(200);
    return (file.body as Buffer).toString('latin1');
  }

  const rowsWith = (csv: string, text: string) =>
    csv.split('\r\n').filter((line) => line.includes(text));

  it('undo takes payment, write-off and VAT back; after an export it books a counter entry', async () => {
    const skipped = await openCase();
    const exported = await openCase();
    // Booked and undone on the same Vienna day, also shortly before midnight UTC.
    await context.suite.tenantPrisma.bankTransaction.update({
      where: { id: skipped.transfer.id },
      data: { booking_date: new Date(`${viennaToday()}T00:00:00.000Z`) },
    });
    await confirm(skipped.transfer.id, {
      invoiceId: skipped.invoice.id,
      writeOff: 'SKONTO',
    }).expect(200);
    await undo(skipped.transfer.id).expect(200);
    await confirm(exported.transfer.id, {
      invoiceId: exported.invoice.id,
      writeOff: 'SKONTO',
    }).expect(200);

    const bookedOn = context.bank.date.toISOString().slice(0, 10);
    await seedTenantLockDate(
      context.suite.tenantPrisma,
      context.suite.tenant.tenantId,
      new Date(`${viennaToday()}T00:00:00.000Z`),
    );
    const first = await exportCsv(bookedOn);
    const booked = rowsWith(first, `Skonto ${exported.number}`);
    expect(booked).toHaveLength(1);
    expect(booked[0]).toMatch(/^51,30;"H";/);
    // Booked and undone on the same day, before any export: nothing to book and nothing to take back.
    expect(rowsWith(first, `Skonto ${skipped.number}`)).toEqual([]);

    await seedTenantLockDate(
      context.suite.tenantPrisma,
      context.suite.tenant.tenantId,
      null,
    );
    await undo(exported.transfer.id).expect(200);
    expect((await invoiceRow(exported.invoice.id)).status).toBe('ISSUED');
    const history = await settlement(exported.invoice.id);
    expect(history.outstanding).toBe('2565.12');
    expect(history.bankPayments[0].writeOff.reversed).toBe(true);

    await seedTenantLockDate(
      context.suite.tenantPrisma,
      context.suite.tenant.tenantId,
      new Date(`${viennaToday()}T00:00:00.000Z`),
    );
    const second = await exportCsv(viennaToday());
    const reversal = rowsWith(second, `Storno Skonto ${exported.number}`);
    expect(reversal).toHaveLength(1);
    expect(reversal[0]).toMatch(/^51,30;"S";/);
    await seedTenantLockDate(
      context.suite.tenantPrisma,
      context.suite.tenant.tenantId,
      null,
    );
  });

  it('AUT-4612: a write-off of a locked month undone later is exported in both months', async () => {
    const { tenantPrisma, tenant } = context.suite;
    const daysAgo = (days: number) =>
      new Date(Date.parse(`${viennaToday()}T00:00:00.000Z`) - days * 86_400_000)
        .toISOString()
        .slice(0, 10);
    const lock = (day: string) =>
      seedTenantLockDate(
        tenantPrisma,
        tenant.tenantId,
        new Date(`${day}T00:00:00.000Z`),
      );
    // More than a month apart, so payment and reversal fall into different months.
    const [bookedOn, reversedOn] = [daysAgo(70), daysAgo(3)];
    const { invoice, number, transfer } = await openCase();
    await tenantPrisma.bankTransaction.update({
      where: { id: transfer.id },
      data: { booking_date: new Date(`${bookedOn}T00:00:00.000Z`) },
    });
    await confirm(transfer.id, {
      invoiceId: invoice.id,
      writeOff: 'SKONTO',
    }).expect(200);

    try {
      await lock(daysAgo(40));
      await undo(transfer.id, reversedOn).expect(200);
      const writeOff = await tenantPrisma.invoiceWriteOff.findFirstOrThrow({
        where: { tenant_id: tenant.tenantId, invoice_id: invoice.id },
      });
      expect(writeOff.reversed_on).toEqual(
        new Date(`${reversedOn}T00:00:00.000Z`),
      );

      await lock(viennaToday());
      const booked = rowsWith(await exportCsv(bookedOn), number);
      const countered = rowsWith(await exportCsv(reversedOn), number);

      expect(booked).toHaveLength(1);
      expect(booked[0]).toMatch(/^51,30;"H";/);
      expect(countered).toHaveLength(1);
      expect(countered[0]).toMatch(/^51,30;"S";/);
    } finally {
      await seedTenantLockDate(tenantPrisma, tenant.tenantId, null);
    }
  });
});
