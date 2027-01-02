import type { TestingModuleBuilder } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import { InvoiceEvidenceStorage } from '../src/settlement/invoice-evidence.storage.js';
import {
  setupAccountingInvoiceSuite,
  type AccountingInvoiceSuite,
} from './helpers/accounting-invoice-suite.js';
import { seedTenantLockDate } from './fiscal-lock-test-utils.js';
import { createRoleBearer } from './helpers/role-session.js';
import { bankFixture } from './support/bank-reconciliation-fixture.js';
import { createTestAuthToken, createTestTenant } from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

// AUT-4237: uncollectable receivables of outgoing invoices with their VAT correction.

/** Net unit price of the two workshop lines: 1,200.00 gross at 20 %, 1,190.00 at 19 %. */
const UNIT_PRICE = 500;
const PDF = Buffer.from('%PDF-1.4\n% Insolvenzedikt\n');

/** Object storage of the evidence files, in memory. */
const files = new Map<string, Buffer>();
const fakeStorage = (builder: TestingModuleBuilder) =>
  builder.overrideProvider(InvoiceEvidenceStorage).useValue({
    store: (file: { writeOffId: string; bytes: Buffer }) => {
      files.set(file.writeOffId, file.bytes);
      return Promise.resolve({ bucket: 'e2e', key: file.writeOffId });
    },
    read: ({ key }: { key: string }) => Promise.resolve(files.get(key)),
    remove: ({ key }: { key: string }) => Promise.resolve(files.delete(key)),
  });

function badDebtApi(context: () => AccountingInvoiceSuite) {
  const api = (method: 'get' | 'post' | 'patch', url: string, token?: string) =>
    request(context().app.getHttpServer())
      [method](`/api${url}`)
      .set('Authorization', `Bearer ${token ?? context().accountingToken}`);

  async function openInvoice() {
    const { id } = await context().createInvoice(true, UNIT_PRICE);
    const row = await context().tenantPrisma.invoice.findFirstOrThrow({
      where: { id, tenant_id: context().tenant.tenantId },
      select: { invoice_number: true },
    });
    return { id, number: row.invoice_number! };
  }

  function writeOff(
    invoiceId: string,
    amount: string,
    options: { token?: string; requestId?: string; feeAmount?: string } = {},
  ) {
    const call = api('post', `/invoices/${invoiceId}/bad-debts`, options.token)
      .field('requestId', options.requestId ?? randomUUID())
      .field('reason', 'INSOLVENCY')
      .field('uncollectibleOn', viennaToday())
      .field('amount', amount)
      .attach('file', PDF, 'edikt.pdf');
    return options.feeAmount
      ? call.field('feeAmount', options.feeAmount)
      : call;
  }

  const reverse = (invoiceId: string, writeOffId: string, token?: string) =>
    api(
      'post',
      `/invoices/${invoiceId}/bad-debts/${writeOffId}/reverse`,
      token,
    ).send({});

  const settlement = async (invoiceId: string) =>
    (await api('get', `/invoices/${invoiceId}/settlement`).expect(200)).body;

  return { api, openInvoice, writeOff, reverse, settlement };
}

describe('Bad debt write-off (AUT-4237, e2e)', () => {
  let suite: AccountingInvoiceSuite;
  const { api, openInvoice, writeOff, reverse, settlement } = badDebtApi(
    () => suite,
  );

  beforeAll(async () => {
    suite = await setupAccountingInvoiceSuite('bad-debt', 'AT', fakeStorage);
  });

  afterAll(async () => teardownTestApp(suite.app, suite.prisma));

  async function openItems() {
    const summary = (
      await api('get', '/finance/receivables/summary').expect(200)
    ).body;
    const rows = (
      await api('get', '/finance/receivables?limit=100').expect(200)
    ).body.data as { id: string; outstanding: string }[];
    const inBuckets = (summary.buckets as { outstanding: string }[]).reduce(
      (sum, bucket) => sum + Number(bucket.outstanding),
      0,
    );
    return {
      total: Number(summary.totalOutstanding),
      inBuckets,
      outstandingOf: (id: string) =>
        rows.find((row) => row.id === id)?.outstanding,
    };
  }

  const transfer = (invoiceId: string, amount: string) =>
    api('post', `/invoices/${invoiceId}/transfer-payments`).send({
      idempotencyKey: randomUUID(),
      bookingDate: viennaToday(),
      amount,
      reference: 'Quote aus der Insolvenz',
    });

  const ledger = async (invoiceId: string) =>
    (
      await suite.tenantPrisma.invoiceWriteOff.findMany({
        where: { invoice_id: invoiceId, tenant_id: suite.tenant.tenantId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      })
    ).map((row) => ({
      reason: row.reason,
      amount: row.amount.toFixed(2),
      net: row.net.toFixed(2),
      tax: row.tax.toFixed(2),
      reversed: row.reversed_on !== null,
    }));

  it('writes off 1200 as 1000 loss and 200 VAT, out of open total and aging, once per request', async () => {
    const invoice = await openInvoice();
    const before = await openItems();
    expect(before.outstandingOf(invoice.id)).toBe('1200.00');

    const preview = await api(
      'get',
      `/invoices/${invoice.id}/bad-debts/preview?amount=1200.00`,
    ).expect(200);
    expect(preview.body).toMatchObject({
      maxAmount: '1200.00',
      net: '1000.00',
      tax: '200.00',
    });

    // No dunning letter was sent, so there is no fee to give up.
    const noFee = await writeOff(invoice.id, '1200.00', {
      feeAmount: '10.00',
    }).expect(409);
    expect(noFee.body.code).toBe('BAD_DEBT_FEE_INVALID');

    const requestId = randomUUID();
    const options = { requestId };
    await writeOff(invoice.id, '1200.00', options).expect(201);
    await writeOff(invoice.id, '1200.00', options).expect(201);

    const history = await settlement(invoice.id);
    expect(history).toMatchObject({
      outstanding: '0.00',
      badDebtOpen: '1200.00',
      badDebts: [
        {
          id: requestId,
          reason: 'INSOLVENCY',
          amount: '1200.00',
          net: '1000.00',
          tax: '200.00',
          feeAmount: null,
          uncollectibleOn: viennaToday(),
          evidenceFileName: 'edikt.pdf',
        },
      ],
    });
    const after = await openItems();
    expect(after.outstandingOf(invoice.id)).toBeUndefined();
    expect(before.total - after.total).toBeCloseTo(1200, 2);
    expect(before.inBuckets - after.inBuckets).toBeCloseTo(1200, 2);

    const evidence = await api(
      'get',
      `/invoices/${invoice.id}/bad-debts/${requestId}/evidence`,
    )
      .responseType('blob')
      .expect(200);
    expect(evidence.body).toEqual(PDF);
  });

  it('keeps the rest of a partial write-off open and takes it back with a counter entry', async () => {
    const invoice = await openInvoice();
    const requestId = randomUUID();
    await writeOff(invoice.id, '480.00', { requestId }).expect(201);

    expect(await settlement(invoice.id)).toMatchObject({
      outstanding: '720.00',
      badDebts: [{ net: '400.00', tax: '80.00' }],
    });
    expect((await openItems()).outstandingOf(invoice.id)).toBe('720.00');

    const tooMuch = await writeOff(invoice.id, '720.01').expect(409);
    expect(tooMuch.body.code).toBe('BAD_DEBT_AMOUNT_INVALID');

    await reverse(invoice.id, requestId).expect(201);
    expect(await settlement(invoice.id)).toMatchObject({
      outstanding: '1200.00',
      badDebtOpen: '0.00',
      badDebts: [{ id: requestId, reversedOn: viennaToday() }],
    });
    expect((await openItems()).outstandingOf(invoice.id)).toBe('1200.00');
    const again = await reverse(invoice.id, requestId).expect(409);
    expect(again.body.code).toBe('BAD_DEBT_ALREADY_REVERSED');
  });

  it('books the VAT again when money comes in later and takes it back with the transfer', async () => {
    const invoice = await openInvoice();
    const requestId = randomUUID();
    await writeOff(invoice.id, '1200.00', { requestId }).expect(201);

    const paid = await transfer(invoice.id, '300.00').expect(201);
    expect(paid.body).toMatchObject({
      outstanding: '0.00',
      badDebtOpen: '900.00',
    });
    const written = {
      reason: 'INSOLVENCY',
      amount: '1200.00',
      net: '1000.00',
      tax: '200.00',
      reversed: false,
    };
    const recovery = {
      reason: 'RECOVERY',
      amount: '-300.00',
      net: '-250.00',
      tax: '-50.00',
      reversed: false,
    };
    expect(await ledger(invoice.id)).toEqual([written, recovery]);

    const blocked = await reverse(invoice.id, requestId).expect(409);
    expect(blocked.body.code).toBe('BAD_DEBT_HAS_RECOVERY');

    await api(
      'post',
      `/invoices/${invoice.id}/transfer-payments/${paid.body.bankPayments[0].id}/reverse`,
    )
      .send({ reason: 'Falsche Rechnung' })
      .expect(201);
    expect(await ledger(invoice.id)).toEqual([
      written,
      { ...recovery, reversed: true },
    ]);
    expect(await settlement(invoice.id)).toMatchObject({
      outstanding: '0.00',
      badDebtOpen: '1200.00',
    });
    await reverse(invoice.id, requestId).expect(201);
  });

  it('is paid once the written-off receivable came in completely', async () => {
    const invoice = await openInvoice();
    await writeOff(invoice.id, '1200.00').expect(201);
    const paid = await transfer(invoice.id, '1200.00').expect(201);
    expect(paid.body).toMatchObject({
      invoiceStatus: 'PAID',
      badDebtOpen: '0.00',
    });
    const refused = await transfer(invoice.id, '0.01').expect(409);
    expect(refused.body.code).toBe('INVOICE_ALREADY_PAID');
  });

  it('refuses SALES and TECH (403), and hides the invoice from another site or tenant (404)', async () => {
    const { app, prisma, tenant, tenantPrisma, siteId } = suite;
    const invoice = await openInvoice();
    const requestId = randomUUID();
    await writeOff(invoice.id, '100.00', { requestId }).expect(201);
    const base = `/invoices/${invoice.id}/bad-debts`;

    for (const role of ['SALES', 'TECH'] as const) {
      const token = await createRoleBearer(app, prisma, tenant, siteId, role);
      await api('get', `${base}/preview`, token).expect(403);
      await writeOff(invoice.id, '100.00', { token }).expect(403);
      await reverse(invoice.id, requestId, token).expect(403);
      await api('get', `${base}/${requestId}/evidence`, token).expect(403);
    }

    const main = await tenantPrisma.site.findFirstOrThrow({
      where: { id: siteId, tenant_id: tenant.tenantId },
    });
    const otherSite = await tenantPrisma.site.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: main.legal_entity_id,
        code: 'BD2',
        name: 'Filiale',
        timezone: 'Europe/Vienna',
        slot_minutes: 30,
        holiday_country_iso: 'AT',
      },
    });
    const otherTenant = await createTestTenant(prisma, 'bad-debt-other');
    const outsiders = [
      await createRoleBearer(app, prisma, tenant, otherSite.id, 'ACCOUNTING'),
      createTestAuthToken(app.get(AuthService), otherTenant),
    ];
    for (const token of outsiders) {
      await api('get', `${base}/preview`, token).expect(404);
      await writeOff(invoice.id, '100.00', { token }).expect(404);
      await reverse(invoice.id, requestId, token).expect(404);
      await api('get', `${base}/${requestId}/evidence`, token).expect(404);
    }
    expect(await ledger(invoice.id)).toHaveLength(1);
  });
});

describe('Bad debt in the accounting export (AUT-4237, e2e)', () => {
  let suite: AccountingInvoiceSuite;
  let legalEntityId: string;
  const { api, openInvoice, writeOff, reverse } = badDebtApi(() => suite);

  beforeAll(async () => {
    // DE: the DATEV export only takes German entities.
    suite = await setupAccountingInvoiceSuite(
      'bad-debt-export',
      'DE',
      fakeStorage,
    );
    const { tenantPrisma, tenant } = suite;
    const bank = await bankFixture(tenantPrisma, tenant.tenantId);
    legalEntityId = bank.ownership.legal_entity_id;
    const profile =
      await tenantPrisma.legalEntityAccountingProfile.findFirstOrThrow({
        where: { tenant_id: tenant.tenantId },
      });
    await tenantPrisma.legalEntityAccountingProfile.updateMany({
      where: { tenant_id: tenant.tenantId },
      data: {
        is_enabled: true,
        serializer_params: {
          ...(profile.serializer_params as object),
          customerPaymentSource: 'BANK_STATEMENT',
          badDebtLossAccount: '2400',
          badDebtTaxAccounts: { vat19: '1776' },
        },
      },
    });
  });

  afterAll(async () => teardownTestApp(suite.app, suite.prisma));

  async function exportRows(number: string): Promise<string[]> {
    const range = {
      legalEntityId,
      dateFrom: viennaToday(),
      dateTo: viennaToday(),
    };
    const admin = suite.authToken;
    const lock = (date: Date | null) =>
      seedTenantLockDate(suite.tenantPrisma, suite.tenant.tenantId, date);
    // Only a locked period can be exported; it is opened again for the next booking.
    await lock(new Date(`${viennaToday()}T00:00:00.000Z`));
    const preview = await api(
      'post',
      '/finance/accounting-exports/preview',
      admin,
    )
      .send(range)
      .expect(200);
    expect(preview.body.blockers).toEqual([]);
    const run = await api('post', '/finance/accounting-exports', admin)
      .send({
        ...range,
        previewHash: preview.body.previewHash,
        profileVersion: preview.body.profileVersion,
        idempotencyKey: `bad-debt-${randomUUID()}`,
        acknowledgeOverlap: true,
      })
      .expect(201);
    const file = await api(
      'get',
      `/finance/accounting-exports/${run.body.id}/download`,
      admin,
    )
      .responseType('blob')
      .expect(200);
    await lock(null);
    return (file.body as Buffer)
      .toString('latin1')
      .split('\r\n')
      .filter((line) => line.includes(`Forderungsverlust ${number}`));
  }

  it('contains loss and VAT correction once and separately with the tax month, the counter booking likewise', async () => {
    const invoice = await openInvoice();
    const requestId = randomUUID();
    await writeOff(invoice.id, '1190.00', { requestId }).expect(201);
    const [year, month] = viennaToday().split('-');
    const text = `Forderungsverlust ${invoice.number} 19% USt ${month}/${year}`;

    const booked = await exportRows(invoice.number);
    expect(booked).toHaveLength(2);
    expect(booked.map((row) => row.split(';').slice(0, 2))).toEqual(
      expect.arrayContaining([
        ['1000,00', '"H"'],
        ['190,00', '"H"'],
      ]),
    );
    for (const row of booked) {
      expect(row).toContain(text);
      expect(row).not.toContain('Storno');
    }

    await reverse(invoice.id, requestId).expect(201);
    const countered = await exportRows(invoice.number);
    expect(countered).toHaveLength(2);
    expect(countered.map((row) => row.split(';').slice(0, 2))).toEqual(
      expect.arrayContaining([
        ['1000,00', '"S"'],
        ['190,00', '"S"'],
      ]),
    );
    for (const row of countered) expect(row).toContain(`Storno ${text}`);
  });
});
