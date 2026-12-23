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

/** 2 × 1,068.80 net at 20 % = 2,565.12 gross; the customer pays 2 % less. */
const UNIT_PRICE = 1068.8;
const PAID = 2513.82;

function caseApi(
  context: () => {
    suite: AccountingInvoiceSuite;
    bank: Awaited<ReturnType<typeof bankFixture>>;
  },
) {
  const api = (method: 'get' | 'post' | 'patch', url: string, token?: string) =>
    request(context().suite.app.getHttpServer())
      [method](`/api${url}`)
      .set('Authorization', `Bearer ${token ?? context().suite.authToken}`);

  async function openCase(amount = PAID) {
    const invoice = await context().suite.createInvoice(true, UNIT_PRICE);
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

  const undo = (id: string) =>
    api('post', `/bank-reconciliation/transactions/${id}/undo`).send({
      expectedVersion: 2,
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

describe('Bank reconciliation write-off (AUT-2915, e2e)', () => {
  let suite: AccountingInvoiceSuite;
  let bank: Awaited<ReturnType<typeof bankFixture>>;
  let tech: string;

  beforeAll(async () => {
    suite = await setupAccountingInvoiceSuite('bank-write-off');
    bank = await bankFixture(suite.tenantPrisma, suite.tenant.tenantId);
    await bank.enable(true);
    tech = await createRoleBearer(
      suite.app,
      suite.prisma,
      suite.tenant,
      suite.siteId,
      'TECH',
    );
  });

  afterAll(async () => teardownTestApp(suite.app, suite.prisma));

  const { api, openCase, confirm, undo, settlement, invoiceRow } = caseApi(
    () => ({ suite, bank }),
  );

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
  let suite: AccountingInvoiceSuite;
  let bank: Awaited<ReturnType<typeof bankFixture>>;

  beforeAll(async () => {
    suite = await setupAccountingInvoiceSuite('bank-write-off-de', 'DE');
    bank = await bankFixture(suite.tenantPrisma, suite.tenant.tenantId);
    await bank.enable(true);
    await suite.tenantPrisma.legalEntityAccountingProfile.updateMany({
      where: { tenant_id: suite.tenant.tenantId },
      data: { is_enabled: true },
    });
  });

  afterAll(async () => teardownTestApp(suite.app, suite.prisma));

  const { api, openCase, confirm, undo, settlement, invoiceRow } = caseApi(
    () => ({ suite, bank }),
  );

  async function exportCsv(day: string): Promise<string> {
    const range = {
      legalEntityId: bank.ownership.legal_entity_id,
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
      .buffer(true)
      .parse((response, done) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    return (file.body as Buffer).toString('latin1');
  }

  const rowsWith = (csv: string, text: string) =>
    csv.split('\r\n').filter((line) => line.includes(text));

  it('undo takes payment, write-off and VAT back; after an export it books a counter entry', async () => {
    const skipped = await openCase();
    const exported = await openCase();
    await confirm(skipped.transfer.id, {
      invoiceId: skipped.invoice.id,
      writeOff: 'SKONTO',
    }).expect(200);
    await undo(skipped.transfer.id).expect(200);
    await confirm(exported.transfer.id, {
      invoiceId: exported.invoice.id,
      writeOff: 'SKONTO',
    }).expect(200);

    const bookedOn = bank.date.toISOString().slice(0, 10);
    await seedTenantLockDate(
      suite.tenantPrisma,
      suite.tenant.tenantId,
      new Date(`${viennaToday()}T00:00:00.000Z`),
    );
    const first = await exportCsv(bookedOn);
    const booked = rowsWith(first, `Skonto ${exported.number}`);
    expect(booked).toHaveLength(1);
    expect(booked[0]).toMatch(/^51,30;"H";/);
    // Undone before the first export: nothing to book and nothing to take back.
    expect(rowsWith(first, `Skonto ${skipped.number}`)).toEqual([]);

    await seedTenantLockDate(suite.tenantPrisma, suite.tenant.tenantId, null);
    await undo(exported.transfer.id).expect(200);
    expect((await invoiceRow(exported.invoice.id)).status).toBe('ISSUED');
    const history = await settlement(exported.invoice.id);
    expect(history.outstanding).toBe('2565.12');
    expect(history.bankPayments[0].writeOff.reversed).toBe(true);

    await seedTenantLockDate(
      suite.tenantPrisma,
      suite.tenant.tenantId,
      new Date(`${viennaToday()}T00:00:00.000Z`),
    );
    const second = await exportCsv(viennaToday());
    const reversal = rowsWith(second, `Storno Skonto ${exported.number}`);
    expect(reversal).toHaveLength(1);
    expect(reversal[0]).toMatch(/^51,30;"S";/);
    await seedTenantLockDate(suite.tenantPrisma, suite.tenant.tenantId, null);
  });
});
