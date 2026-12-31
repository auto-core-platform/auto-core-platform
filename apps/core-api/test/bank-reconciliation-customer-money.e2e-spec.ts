import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import {
  setupAccountingInvoiceSuite,
  type AccountingInvoiceSuite,
} from './helpers/accounting-invoice-suite.js';
import { sendWhileIssueHoldsSite } from './helpers/lock-order.js';
import { createRoleBearer } from './helpers/role-session.js';
import { PdfStorage } from '../src/common/pdf/pdf-storage.js';
import { normalizeVendorInvoiceNumber } from '../src/purchase/purchase-invoice.helpers.js';
import { seedTenantLockDate } from './fiscal-lock-test-utils.js';
import { bankFixture } from './support/bank-reconciliation-fixture.js';
import { teardownTestApp } from './test-lifecycle.js';
import { createCompanyPayer } from './bill-to-test-utils.js';

const RECEIVING_IBAN = 'AT611904300234573201';
const PAYER_IBAN = 'AT483200000012345864';

function camt(id: string, amount: string, remitter: string, text: string) {
  return Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt>
<Id>${id}</Id><Acct><Id><IBAN>${RECEIVING_IBAN}</IBAN></Id></Acct>
<Ntry><Amt Ccy="EUR">${amount}</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts>
<BookgDt><Dt>${viennaToday()}</Dt></BookgDt><AcctSvcrRef>${id}</AcctSvcrRef>
<NtryDtls><TxDtls><RltdPties><Dbtr><Nm>${remitter}</Nm></Dbtr><DbtrAcct><Id><IBAN>${PAYER_IBAN}</IBAN></Id></DbtrAcct></RltdPties>
<RmtInf><Ustrd>${text}</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>
</Stmt></BkToCstmrStmt></Document>`,
    'utf8',
  );
}

describe('Bank reconciliation money without invoice (AUT-2925, e2e)', () => {
  let suite: AccountingInvoiceSuite;
  let bank: Awaited<ReturnType<typeof bankFixture>>;
  let tech: string;

  beforeAll(async () => {
    process.env.INVOICE_PDF_BUCKET ||= 'test-invoice-pdf';
    suite = await setupAccountingInvoiceSuite(
      'bank-customer-money',
      'AT',
      (builder) =>
        builder.overrideProvider(PdfStorage).useValue({
          publishImmutableObject: () => Promise.resolve(),
        }),
    );
    bank = await bankFixture(suite.tenantPrisma, suite.tenant.tenantId);
    await bank.enable(true);
    await suite.tenantPrisma.legalEntity.updateMany({
      where: { tenant_id: suite.tenant.tenantId },
      data: { iban: RECEIVING_IBAN },
    });
    tech = await createRoleBearer(
      suite.app,
      suite.prisma,
      suite.tenant,
      suite.siteId,
      'TECH',
    );
  });
  afterAll(async () => teardownTestApp(suite.app, suite.prisma));

  const call = (
    method: 'get' | 'post' | 'patch' | 'delete',
    url: string,
    token = suite.accountingToken,
  ) =>
    request(suite.app.getHttpServer())
      [method](`/api${url}`)
      .set(
        'Authorization',
        token.startsWith('Bearer ') ? token : `Bearer ${token}`,
      );

  const transaction = (id: string) =>
    suite.tenantPrisma.bankTransaction.findFirstOrThrow({
      where: { id, tenant_id: suite.tenant.tenantId },
    });

  const openAdvances = async () =>
    (await call('get', '/finance/receivables/advances').expect(200)).body
      .items as {
      id: string;
      customerId: string;
      remainingAmount: string;
      due: boolean;
    }[];

  async function fileCredit(amount: number, text: string) {
    const transfer = await bank.transfer(text, amount);
    await call(
      'post',
      `/bank-reconciliation/transactions/${transfer.id}/customer-credit`,
    )
      .send({ expectedVersion: transfer.version, customerId: suite.customerId })
      .expect(200);
    return transfer;
  }

  it('keeps money as customer credit, shows it in the file and offsets it with the next invoice', async () => {
    const transfer = await fileCredit(250, 'Anzahlung Winterreifen');

    expect((await transaction(transfer.id)).status).toBe('IGNORED');
    const [advance] = (await openAdvances()).filter(
      (item) => item.customerId === suite.customerId,
    );
    expect(advance).toMatchObject({ remainingAmount: '250.00', due: false });
    // The customer file reads its credit from the receivables summary.
    const summary = await call(
      'get',
      `/finance/receivables/summary?customerId=${suite.customerId}`,
    ).expect(200);
    expect(summary.body.customerCredit).toBe('250.00');

    const invoice = await suite.createInvoice(true, 100);
    const candidates = await call(
      'get',
      `/invoices/${invoice.id}/customer-advances`,
    ).expect(200);
    expect(candidates.body.items).toHaveLength(1);
    const suggested = candidates.body.items[0].suggestedAmount as string;
    const outstanding = async () =>
      Number(
        (await call('get', `/invoices/${invoice.id}/settlement`).expect(200))
          .body.outstanding,
      );
    const before = await outstanding();
    await call(
      'post',
      `/invoices/${invoice.id}/customer-advances/${advance.id}/offset`,
    )
      .send({
        idempotencyKey: randomUUID(),
        bookingDate: viennaToday(),
        amount: suggested,
      })
      .expect(201);
    expect(await outstanding()).toBeCloseTo(before - Number(suggested), 2);

    // Used credit cannot be taken back.
    const refused = await call(
      'post',
      `/bank-reconciliation/transactions/${transfer.id}/undo`,
    )
      .send({ expectedVersion: transfer.version + 1 })
      .expect(409);
    expect(refused.body.code).toBe('BANK_CUSTOMER_CREDIT_USED');
  });

  it('offsets credit without an invoice while an invoice is issued at the same site', async () => {
    await fileCredit(33, 'Spende');
    const advance = (await openAdvances()).find(
      (item) => item.remainingAmount === '33.00',
    )!;
    const invoice = await suite.createInvoice(true, 100);

    const response = await sendWhileIssueHoldsSite(
      {
        prisma: suite.prisma,
        tenantPrisma: suite.tenantPrisma,
        tenantId: suite.tenant.tenantId,
        siteId: suite.siteId,
      },
      () =>
        call(
          'post',
          `/invoices/${invoice.id}/customer-advances/${advance.id}/offset`,
        ).send({
          idempotencyKey: randomUUID(),
          bookingDate: viennaToday(),
          amount: '33.00',
        }),
    );

    expect(response.status).toBe(201);
    expect((await openAdvances()).some((item) => item.id === advance.id)).toBe(
      false,
    );
  }, 30_000);

  it('flags old credit as a task and pays it back once', async () => {
    await fileCredit(80, 'Spende');
    const advance = (await openAdvances()).find(
      (item) => item.remainingAmount === '80.00',
    )!;
    await suite.tenantPrisma.customerAdvance.update({
      where: { id: advance.id },
      data: { received_on: new Date(Date.now() - 40 * 86_400_000) },
    });
    expect(
      (await openAdvances()).find((item) => item.id === advance.id)?.due,
    ).toBe(true);

    await call('post', `/finance/receivables/advances/${advance.id}/pay-back`)
      .send({ reference: 'RF-80' })
      .expect(204);
    await call('post', `/finance/receivables/advances/${advance.id}/pay-back`)
      .send({ reference: 'RF-80' })
      .expect(409);
    expect((await openAdvances()).some((item) => item.id === advance.id)).toBe(
      false,
    );
  });

  it('takes the age limit from the finance settings', async () => {
    await fileCredit(81, 'Spende');
    const advance = (await openAdvances()).find(
      (item) => item.remainingAmount === '81.00',
    )!;
    await suite.tenantPrisma.customerAdvance.update({
      where: { id: advance.id },
      data: { received_on: new Date(Date.now() - 40 * 86_400_000) },
    });
    const due = async () =>
      (await openAdvances()).find((item) => item.id === advance.id)?.due;
    const setDays = (days: number) =>
      call('patch', '/finance/settings', suite.authToken)
        .send({ customer_advance_due_days: days })
        .expect(200);

    await setDays(60);
    expect(await due()).toBe(false);
    await setDays(30);
    expect(await due()).toBe(true);
  });

  it('pays back again what a reversed offset opens', async () => {
    const transfer = await fileCredit(64, 'Spende');
    const advance = (await openAdvances()).find(
      (item) => item.remainingAmount === '64.00',
    )!;
    const invoice = await suite.createInvoice(true, 100);
    await call(
      'post',
      `/invoices/${invoice.id}/customer-advances/${advance.id}/offset`,
    )
      .send({
        idempotencyKey: randomUUID(),
        bookingDate: viennaToday(),
        amount: '24.00',
      })
      .expect(201);
    const payBack = () =>
      call('post', `/finance/receivables/advances/${advance.id}/pay-back`)
        .send({ reference: 'RF-64' })
        .expect(204);
    await payBack();

    const offset = await suite.tenantPrisma.payment.findFirstOrThrow({
      where: {
        tenant_id: suite.tenant.tenantId,
        customer_advance_id: advance.id,
      },
    });
    await call(
      'post',
      `/invoices/${invoice.id}/credit-movements/${offset.id}/reverse`,
    )
      .send({ reason: 'Falsche Rechnung' })
      .expect(201);
    expect(
      (await openAdvances()).find((item) => item.id === advance.id),
    ).toMatchObject({ remainingAmount: '24.00' });

    await payBack();
    const stored = await suite.tenantPrisma.customerAdvance.findFirstOrThrow({
      where: { id: advance.id, tenant_id: suite.tenant.tenantId },
    });
    expect(Number(stored.paid_back_amount)).toBe(64);
    expect(Number(stored.remaining_amount)).toBe(0);
    expect(stored.bank_transaction_id).toBe(transfer.id);
  });

  it('creates a down payment invoice for a chosen order and no tax for credit without purpose', async () => {
    const order = await call('post', '/sales-orders', suite.authToken)
      .send({
        customer_id: suite.customerId,
        items: [
          {
            description: 'Winterreifen',
            quantity: 4,
            unit_price: 100,
            tax_rate: 20,
          },
        ],
      })
      .expect(201);
    const offered = await call(
      'get',
      `/bank-reconciliation/customers/${suite.customerId}/orders`,
    ).expect(200);
    expect(offered.body.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: order.body.id, kind: 'SALES_ORDER' }),
      ]),
    );
    const before = await suite.tenantPrisma.invoice.count({
      where: { tenant_id: suite.tenant.tenantId },
    });
    await fileCredit(20, 'ohne Zweck');
    expect(
      await suite.tenantPrisma.invoice.count({
        where: { tenant_id: suite.tenant.tenantId },
      }),
    ).toBe(before);

    const transfer = await bank.transfer('Anzahlung Winterreifen', 250);
    await call(
      'post',
      `/bank-reconciliation/transactions/${transfer.id}/down-payment`,
    )
      .send({ expectedVersion: transfer.version, salesOrderId: order.body.id })
      .expect(200);
    expect((await transaction(transfer.id)).status).toBe('MATCHED');
    const downPayments = await call(
      'get',
      '/down-payments?salesOrderId=' + order.body.id,
      suite.authToken,
    ).expect(200);
    expect(JSON.stringify(downPayments.body)).toContain('250.00');
  });

  const invoiceCount = () =>
    suite.tenantPrisma.invoice.count({
      where: { tenant_id: suite.tenant.tenantId },
    });

  async function salesOrder() {
    const order = await call('post', '/sales-orders', suite.authToken)
      .send({
        customer_id: suite.customerId,
        items: [
          {
            description: 'Sommerreifen',
            quantity: 4,
            unit_price: 100,
            tax_rate: 20,
          },
        ],
      })
      .expect(201);
    return order.body.id as string;
  }

  const bookDownPayment = (
    transfer: { id: string; version: number },
    salesOrderId: string,
  ) =>
    call(
      'post',
      `/bank-reconciliation/transactions/${transfer.id}/down-payment`,
    ).send({ expectedVersion: transfer.version, salesOrderId });

  const offeredTo = async (customerId: string) =>
    (
      await call(
        'get',
        `/bank-reconciliation/customers/${customerId}/orders`,
      ).expect(200)
    ).body.items.map((item: { id: string }) => item.id);

  it('WHEN a sales order has another invoice recipient THEN only the recipient is offered it', async () => {
    const payer = await createCompanyPayer(
      suite.tenantPrisma,
      suite.tenant.tenantId,
      'Bau',
    );
    const orderId = await salesOrder();
    await call('patch', `/sales-orders/${orderId}`, suite.authToken)
      .send({ billToCustomerId: payer.id })
      .expect(200);

    expect(await offeredTo(payer.id)).toContain(orderId);
    expect(await offeredTo(suite.customerId)).not.toContain(orderId);
  });

  it('WHEN a sales order is handed over THEN it is no longer offered for a down payment (AUT-4530)', async () => {
    const orderId = await salesOrder();
    expect(await offeredTo(suite.customerId)).toContain(orderId);

    await suite.tenantPrisma.salesOrder.update({
      where: { id: orderId },
      data: { status: 'DELIVERED' },
      select: { id: true },
    });

    expect(await offeredTo(suite.customerId)).not.toContain(orderId);
  });

  it('issues no down payment invoice when the booking day is locked', async () => {
    const orderId = await salesOrder();
    const created = await bank.transfer('Anzahlung Sommerreifen', 120);
    // An earlier day: today, the date of the down payment invoice, stays open.
    const transfer = await suite.tenantPrisma.bankTransaction.update({
      where: { id: created.id },
      data: { booking_date: new Date(Date.now() - 40 * 86_400_000) },
    });
    const before = await invoiceCount();
    await seedTenantLockDate(
      suite.tenantPrisma,
      suite.tenant.tenantId,
      transfer.booking_date,
    );
    try {
      await bookDownPayment(transfer, orderId).expect(422);
      expect(await invoiceCount()).toBe(before);
    } finally {
      await seedTenantLockDate(suite.tenantPrisma, suite.tenant.tenantId, null);
    }
  });

  it('books the transfer on an open down payment invoice instead of issuing a second one', async () => {
    const orderId = await salesOrder();
    await call('post', '/down-payments', suite.authToken)
      .send({ salesOrderId: orderId, amount: 120 })
      .expect(201);
    const before = await invoiceCount();
    const transfer = await bank.transfer('Anzahlung Sommerreifen', 120);

    await bookDownPayment(transfer, orderId).expect(200);

    expect(await invoiceCount()).toBe(before);
    expect((await transaction(transfer.id)).status).toBe('MATCHED');
  });

  it('records a bonus from its document for two tax rates, or nothing', async () => {
    const vendor = await suite.tenantPrisma.vendor.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        name: 'Reifen GmbH',
        email: `bonus-doc-${Date.now()}@test.invalid`,
        account_number: '79002',
      },
    });
    const transfer = await bank.transfer('Bonus Q4', 950);
    const file = (secondRate: number) =>
      call(
        'post',
        `/bank-reconciliation/transactions/${transfer.id}/supplier-bonus-document`,
      )
        .field('expectedVersion', String(transfer.version))
        .field('vendorId', vendor.id)
        .field('creditNumber', 'Q4-2')
        .field('creditDate', viennaToday())
        .field(
          'lines',
          JSON.stringify([
            { amount: 600, taxRate: 20 },
            { amount: 350, taxRate: secondRate },
          ]),
        )
        .attach('file', Buffer.from('%PDF-1.4 bonus'), 'bonus.pdf');
    const notes = () =>
      suite.tenantPrisma.vendorCreditNote.findMany({
        where: { tenant_id: suite.tenant.tenantId, vendor_id: vendor.id },
        orderBy: { total_amount: 'asc' },
      });

    const disallowed = await file(11).expect(400);
    expect(disallowed.body.code).toBe(
      'VENDOR_CREDIT_NOTE_TAX_RATE_NOT_ALLOWED',
    );
    expect(await notes()).toHaveLength(0);

    // The second note fails inside the transaction: the first one is rolled back with it.
    const taken = await suite.tenantPrisma.vendorCreditNote.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        vendor_id: vendor.id,
        legal_entity_id: bank.ownership.legal_entity_id,
        credit_number: 'Q4-2 (10 %)',
        credit_number_normalized: normalizeVendorInvoiceNumber('Q4-2 (10 %)'),
        credit_date: new Date(viennaToday()),
        total_amount: 1,
        remaining_amount: 1,
        tax_rate: 10,
        document_storage_bucket: 'e2e',
        document_storage_key: `e2e/${vendor.id}.pdf`,
        document_sha256: 'e2e',
        document_filename: 'bonus.pdf',
        document_content_type: 'application/pdf',
        document_size_bytes: 1,
      },
    });
    await file(10).expect(409);
    expect((await notes()).map((note) => note.id)).toEqual([taken.id]);
    await suite.tenantPrisma.vendorCreditNote.deleteMany({
      where: { id: taken.id, tenant_id: suite.tenant.tenantId },
    });

    await file(10).expect(200);
    expect(
      (await notes()).map((note) => [
        note.credit_number,
        Number(note.tax_rate),
        Number(note.remaining_amount),
      ]),
    ).toEqual([
      ['Q4-2 (10 %)', 10, 0],
      ['Q4-2 (20 %)', 20, 0],
    ]);
    expect((await transaction(transfer.id)).status).toBe('IGNORED');
  });

  it('books a supplier bonus only with a matching document split', async () => {
    const vendor = await suite.tenantPrisma.vendor.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        name: 'Teile GmbH',
        email: `bonus-${Date.now()}@test.invalid`,
        account_number: '79001',
      },
    });
    // Seeded: recording a note needs object storage, covered by vendor-credit-note.e2e-spec.ts.
    const note = await suite.tenantPrisma.vendorCreditNote.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        vendor_id: vendor.id,
        legal_entity_id: bank.ownership.legal_entity_id,
        credit_number: 'Bonus 2026',
        credit_number_normalized: 'BONUS2026',
        credit_date: new Date(viennaToday()),
        total_amount: 950,
        remaining_amount: 950,
        tax_rate: 20,
        document_storage_bucket: 'e2e',
        document_storage_key: `e2e/${vendor.id}.pdf`,
        document_sha256: 'e2e',
        document_filename: 'bonus.pdf',
        document_content_type: 'application/pdf',
        document_size_bytes: 1,
      },
    });
    const short = await bank.transfer('Bonusgutschrift 2026', 900);
    const refused = await call(
      'post',
      `/bank-reconciliation/transactions/${short.id}/supplier-bonus`,
    )
      .send({ expectedVersion: short.version, creditNoteIds: [note.id] })
      .expect(422);
    expect(refused.body.code).toBe('BANK_BONUS_AMOUNT_MISMATCH');

    const transfer = await bank.transfer('Bonusgutschrift 2026', 950);
    await call(
      'post',
      `/bank-reconciliation/transactions/${transfer.id}/supplier-bonus`,
    )
      .send({ expectedVersion: transfer.version, creditNoteIds: [note.id] })
      .expect(200);
    const stored = await suite.tenantPrisma.vendorCreditNote.findFirstOrThrow({
      where: { id: note.id, tenant_id: suite.tenant.tenantId },
    });
    expect(Number(stored.remaining_amount)).toBe(0);
    expect(stored.refunded_bank_transaction_id).toBe(transfer.id);

    await call('post', `/bank-reconciliation/transactions/${transfer.id}/undo`)
      .send({ expectedVersion: transfer.version + 1 })
      .expect(200);
    const released = await suite.tenantPrisma.vendorCreditNote.findFirstOrThrow(
      {
        where: { id: note.id, tenant_id: suite.tenant.tenantId },
      },
    );
    expect(Number(released.remaining_amount)).toBe(950);
    expect(released.refunded_bank_transaction_id).toBeNull();
  });

  it('remembers an ignore reason per IBAN, applies it on import and lets the rule be edited and deleted', async () => {
    const upload = (file: Buffer, name: string) =>
      call('post', '/bank-reconciliation/imports').attach('file', file, name);
    await upload(
      camt('IGN-1', '12.00', 'Muster Versicherung', 'Praemie'),
      'a.xml',
    ).expect(200);
    const first = await suite.tenantPrisma.bankTransaction.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId, bank_ref: 'IGN-1' },
    });
    await call('post', `/bank-reconciliation/transactions/${first.id}/ignore`)
      .send({
        expectedVersion: first.version,
        reason: 'Versicherung',
        remember: true,
      })
      .expect(200);

    await upload(
      camt('IGN-2', '13.00', 'Muster Versicherung', 'Praemie'),
      'b.xml',
    ).expect(200);
    const second = await suite.tenantPrisma.bankTransaction.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId, bank_ref: 'IGN-2' },
    });
    expect(second.status).toBe('IGNORED');

    const rules = await call('get', '/bank-reconciliation/ignore-rules').expect(
      200,
    );
    expect(rules.body.items).toEqual([
      expect.objectContaining({ reason: 'Versicherung', isCredit: true }),
    ]);
    const ruleId = rules.body.items[0].id as string;
    await call('patch', `/bank-reconciliation/ignore-rules/${ruleId}`)
      .send({ reason: 'Leasing' })
      .expect(204);
    await call('delete', `/bank-reconciliation/ignore-rules/${ruleId}`).expect(
      204,
    );

    await upload(
      camt('IGN-3', '14.00', 'Muster Versicherung', 'Praemie'),
      'c.xml',
    ).expect(200);
    const third = await suite.tenantPrisma.bankTransaction.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId, bank_ref: 'IGN-3' },
    });
    expect(third.status).toBe('UNMATCHED');
  });

  it('keeps a role without bank and transfer rights out (403)', async () => {
    const transfer = await bank.transfer('Spende', 5);
    const id = '00000000-0000-4000-8000-000000000000';
    const posts = [
      `/bank-reconciliation/transactions/${transfer.id}/customer-credit`,
      `/bank-reconciliation/transactions/${transfer.id}/down-payment`,
      `/bank-reconciliation/transactions/${transfer.id}/supplier-bonus`,
      `/bank-reconciliation/transactions/${transfer.id}/supplier-bonus-document`,
      `/finance/receivables/advances/${id}/pay-back`,
      `/invoices/${id}/customer-advances/${id}/offset`,
    ];
    for (const url of posts) {
      await call('post', url, tech).send({}).expect(403);
    }
    for (const url of [
      '/bank-reconciliation/ignore-rules',
      `/bank-reconciliation/customers/${suite.customerId}/orders`,
      '/finance/receivables/advances',
      `/invoices/${id}/customer-advances`,
    ]) {
      await call('get', url, tech).expect(403);
    }
    await call('patch', `/bank-reconciliation/ignore-rules/${id}`, tech)
      .send({ reason: 'x' })
      .expect(403);
    await call(
      'delete',
      `/bank-reconciliation/ignore-rules/${id}`,
      tech,
    ).expect(403);
  });
});
