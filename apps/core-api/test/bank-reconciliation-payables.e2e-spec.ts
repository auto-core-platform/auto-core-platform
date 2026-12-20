import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { bankFixture } from './support/bank-reconciliation-fixture.js';
import {
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const SUPPLIER = 'Teile Lieferant GmbH';

function statement(
  receivingIban: string,
  entries: { amount: string; bankRef: string; payee: string; text: string }[],
) {
  const day = new Date().toISOString().slice(0, 10);
  const xml = entries
    .map(
      (
        e,
      ) => `<Ntry><Amt Ccy="EUR">${e.amount}</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>BOOK</Sts>
        <BookgDt><Dt>${day}</Dt></BookgDt><AcctSvcrRef>${e.bankRef}</AcctSvcrRef>
        <NtryDtls><TxDtls><RltdPties><Cdtr><Nm>${e.payee}</Nm></Cdtr></RltdPties>
        <RmtInf><Ustrd>${e.text}</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>`,
    )
    .join('');
  return Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02">
    <BkToCstmrStmt><Stmt><Id>S-${randomUUID()}</Id><Acct><Id><IBAN>${receivingIban}</IBAN></Id></Acct>${xml}
    </Stmt></BkToCstmrStmt></Document>`,
    'utf8',
  );
}

describe('Bank reconciliation: debits against incoming bills (e2e)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let otherPrisma: PrismaService;
  let fixture: Awaited<ReturnType<typeof bankFixture>>;
  let admin: string;
  let sales: string;
  let otherAdmin: string;
  let tenantId: string;
  let otherTenantId: string;
  let vendorId: string;
  const path = (id: string) => `/api/bank-reconciliation/transactions/${id}`;
  const day = new Date(new Date().toISOString().slice(0, 10));

  beforeAll(async () => {
    app = (await Test.createTestingModule({ imports: [AppModule] }).compile())
      .createNestApplication()
      .setGlobalPrefix('api')
      .useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    base = app.get(PrismaService);
    const tenant = await createTestTenant(base, 'bank-payables');
    const other = await createTestTenant(base, 'bank-payables-other');
    tenantId = tenant.tenantId;
    otherTenantId = other.tenantId;
    prisma = createTenantAwarePrisma(base, tenantId);
    otherPrisma = createTenantAwarePrisma(base, other.tenantId);
    fixture = await bankFixture(prisma, tenantId);
    admin = `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`;
    otherAdmin = `Bearer ${createTestAuthToken(app.get(AuthService), other)}`;
    sales = await createMemberBearer(
      base,
      app.get(AuthService),
      tenant,
      'SALES',
    );
    await fixture.enable(true);
    await prisma.legalEntity.update({
      where: { id: fixture.site.legal_entity_id },
      data: { iban: fixture.receivingIban },
    });
    vendorId = (
      await prisma.vendor.create({
        data: {
          tenant_id: tenantId,
          name: SUPPLIER,
          email: `vendor-${randomUUID()}@example.com`,
          account_number: `7${Date.now().toString().slice(-8)}`,
        },
      })
    ).id;
  });

  afterAll(async () => teardownTestApp(app, base));

  const bill = (
    number: string,
    total: number,
    extra: Record<string, unknown> = {},
  ) =>
    prisma.purchaseInvoice.create({
      data: {
        tenant_id: tenantId,
        vendor_id: vendorId,
        invoice_number: number,
        vendor_invoice_number: `V-${number}`,
        vendor_invoice_number_normalized: `v-${number.toLowerCase()}`,
        status: 'POSTED',
        invoice_date: day,
        due_date: day,
        total_amount: total,
        ...extra,
      },
    });

  const debit = async (amount: number, reference: string, payee = SUPPLIER) => {
    const transfer = await fixture.transfer(reference, amount, { name: payee });
    return prisma.bankTransaction.update({
      where: { id: transfer.id },
      data: { is_credit: false },
    });
  };

  const suggestions = (id: string, header = admin) =>
    request(app.getHttpServer())
      .get(`${path(id)}/suggestions`)
      .set('Authorization', header);
  const confirm = (
    id: string,
    invoiceId: string,
    version = 1,
    header = admin,
  ) =>
    request(app.getHttpServer())
      .post(`${path(id)}/confirm`)
      .set('Authorization', header)
      .send({ invoiceId, expectedVersion: version });
  const undo = (id: string, version = 2) =>
    request(app.getHttpServer())
      .post(`${path(id)}/undo`)
      .set('Authorization', admin)
      .send({ expectedVersion: version });
  const billState = (id: string) =>
    prisma.purchaseInvoice.findFirstOrThrow({
      where: { tenant_id: tenantId, id },
      select: {
        status: true,
        payments: {
          select: {
            id: true,
            amount: true,
            discount_amount: true,
            cancelled_at: true,
            bank_transaction_id: true,
          },
        },
      },
    });

  it('suggests the open bill for a supplier payment and settles it on confirm', async () => {
    const invoice = await bill('ER-PAY-1', 763.2);
    const transfer = await debit(763.2, 'Zahlung');

    const found = await suggestions(transfer.id).expect(200);
    expect(found.body.data[0]).toMatchObject({
      invoiceId: invoice.id,
      invoiceNumber: 'ER-PAY-1',
      outstandingAmount: '763.20',
      suggestedAmount: '763.20',
      reasons: expect.arrayContaining([
        { code: 'AMOUNT_EXACT', value: '763.20' },
        { code: 'NAME_SIMILAR', value: SUPPLIER },
      ]),
    });

    const confirmed = await confirm(transfer.id, invoice.id).expect(200);
    expect(confirmed.body).toMatchObject({
      status: 'MATCHED',
      version: 2,
      unallocatedAmount: '0.00',
      allocations: [{ invoiceId: invoice.id, amount: '763.20' }],
    });
    const state = await billState(invoice.id);
    expect(state.status).toBe('PAID');
    expect(state.payments).toHaveLength(1);
    expect(state.payments[0].bank_transaction_id).toBe(transfer.id);

    const retry = await confirm(transfer.id, invoice.id).expect(200);
    expect(retry.body.version).toBe(2);
    expect((await billState(invoice.id)).payments).toHaveLength(1);

    const listed = await request(app.getHttpServer())
      .get('/api/bank-reconciliation/transactions?status=MATCHED&limit=50')
      .set('Authorization', admin)
      .expect(200);
    const row = listed.body.data.find(
      (item: { id: string }) => item.id === transfer.id,
    );
    expect(row.allocations).toEqual([
      expect.objectContaining({
        invoice_number: 'ER-PAY-1',
        customer_name: SUPPLIER,
        amount: '763.20',
      }),
    ]);
  });

  it('books the Skonto when the debit is the open amount less Skonto', async () => {
    const invoice = await bill('ER-PAY-SKONTO', 1000, {
      skonto_percent: 2,
      skonto_deadline: new Date(day.getTime() + 7 * 86_400_000),
    });
    const transfer = await debit(980, 'ER-PAY-SKONTO');
    const found = await suggestions(transfer.id).expect(200);
    expect(found.body.data[0]).toMatchObject({
      invoiceId: invoice.id,
      suggestedAmount: '980.00',
      remainingInvoiceAmount: '0.00',
      reasons: expect.arrayContaining([
        { code: 'SKONTO_AMOUNT', value: '20.00' },
      ]),
    });
    await confirm(transfer.id, invoice.id).expect(200);
    const state = await billState(invoice.id);
    expect(state.status).toBe('PAID');
    expect(state.payments[0].amount.toFixed(2)).toBe('980.00');
    expect(state.payments[0].discount_amount.toFixed(2)).toBe('20.00');
  });

  it('undo cancels the booked payment and reopens the bill', async () => {
    const invoice = await bill('ER-PAY-UNDO', 250);
    const transfer = await debit(250, 'ER-PAY-UNDO');
    await confirm(transfer.id, invoice.id).expect(200);

    const undone = await undo(transfer.id).expect(200);
    expect(undone.body).toMatchObject({
      status: 'UNMATCHED',
      allocations: [],
      unallocatedAmount: '250.00',
    });
    const state = await billState(invoice.id);
    expect(state.status).toBe('POSTED');
    expect(state.payments[0].cancelled_at).not.toBeNull();
    // The bill is a suggestion again.
    const again = await suggestions(transfer.id).expect(200);
    expect(again.body.data[0].invoiceId).toBe(invoice.id);
  });

  it('links a payment recorded by hand instead of booking it twice; undo only unlinks it', async () => {
    const invoice = await bill('ER-PAY-LINK', 410, { status: 'PAID' });
    const manual = await prisma.purchaseInvoicePayment.create({
      data: {
        tenant_id: tenantId,
        purchase_invoice_id: invoice.id,
        paid_at: day,
        amount: 410,
      },
    });
    const transfer = await debit(410, 'ER-PAY-LINK');

    const found = await suggestions(transfer.id).expect(200);
    expect(found.body.data[0]).toMatchObject({
      invoiceId: invoice.id,
      reasons: expect.arrayContaining([
        { code: 'PAYMENT_ALREADY_RECORDED', value: '410.00' },
      ]),
    });
    const confirmed = await confirm(transfer.id, invoice.id).expect(200);
    expect(confirmed.body.allocations).toEqual([
      { id: manual.id, invoiceId: invoice.id, amount: '410.00' },
    ]);
    let state = await billState(invoice.id);
    expect(state.payments).toHaveLength(1);
    expect(state.payments[0].bank_transaction_id).toBe(transfer.id);

    await undo(transfer.id).expect(200);
    state = await billState(invoice.id);
    expect(state.status).toBe('PAID');
    expect(state.payments).toHaveLength(1);
    expect(state.payments[0]).toMatchObject({
      cancelled_at: null,
      bank_transaction_id: null,
    });
  });

  it('rejects a debit higher than the open amount and a stale version', async () => {
    const invoice = await bill('ER-PAY-OVER', 100);
    const transfer = await debit(150, 'ER-PAY-OVER');
    await confirm(transfer.id, invoice.id).expect(409);
    await confirm(transfer.id, invoice.id, 7).expect(409);
    expect((await billState(invoice.id)).payments).toHaveLength(0);
  });

  it('keeps tenants apart: a foreign bill is neither suggested nor bookable', async () => {
    const other = await otherPrisma.vendor.create({
      data: {
        tenant_id: otherTenantId,
        name: SUPPLIER,
        email: `vendor-${randomUUID()}@example.com`,
        account_number: `8${Date.now().toString().slice(-8)}`,
      },
    });
    const foreign = await otherPrisma.purchaseInvoice.create({
      data: {
        tenant_id: other.tenant_id,
        vendor_id: other.id,
        invoice_number: 'ER-FOREIGN',
        vendor_invoice_number: 'V-FOREIGN',
        status: 'POSTED',
        invoice_date: day,
        due_date: day,
        total_amount: 333.33,
      },
    });
    const transfer = await debit(333.33, 'ER-FOREIGN');
    const found = await suggestions(transfer.id).expect(200);
    expect(found.body.data).toEqual([]);
    await confirm(transfer.id, foreign.id).expect(404);
    await suggestions(transfer.id, otherAdmin).expect(404);
  });

  it('refuses members without reconciliation access', async () => {
    const invoice = await bill('ER-PAY-ROLE', 55);
    const transfer = await debit(55, 'ER-PAY-ROLE');
    await suggestions(transfer.id, sales).expect(403);
    await confirm(transfer.id, invoice.id, 1, sales).expect(403);
    expect((await billState(invoice.id)).payments).toHaveLength(0);
  });

  it('import lists a supplier debit as open and keeps fees and rent out of the list', async () => {
    await bill('ER-PAY-IMPORT', 88.5);
    const file = statement(fixture.receivingIban, [
      {
        amount: '88.50',
        bankRef: `ref-${randomUUID()}`,
        payee: SUPPLIER,
        text: 'ER-PAY-IMPORT',
      },
      {
        amount: '12.00',
        bankRef: `ref-${randomUUID()}`,
        payee: 'Bank Kontofuehrung',
        text: 'Entgelt',
      },
    ]);
    const imported = await request(app.getHttpServer())
      .post('/api/bank-reconciliation/imports')
      .set('Authorization', admin)
      .attach('file', file, 'debits.xml')
      .expect(200);
    expect(imported.body).toMatchObject({ importedDebitCount: 2 });

    const open = await request(app.getHttpServer())
      .get('/api/bank-reconciliation/transactions?status=UNMATCHED&limit=100')
      .set('Authorization', admin)
      .expect(200);
    const openDebits = open.body.data.filter(
      (item: { is_credit: boolean }) => !item.is_credit,
    );
    expect(openDebits.map((item: { amount: string }) => item.amount)).toContain(
      '88.50',
    );
    expect(
      openDebits.map((item: { amount: string }) => item.amount),
    ).not.toContain('12.00');

    const ignored = await request(app.getHttpServer())
      .get(
        '/api/bank-reconciliation/transactions?status=IGNORED&direction=DEBIT&limit=100',
      )
      .set('Authorization', admin)
      .expect(200);
    expect(
      ignored.body.data.map((item: { amount: string }) => item.amount),
    ).toContain('12.00');
  });
});
