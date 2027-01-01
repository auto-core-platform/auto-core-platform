import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { startBankApp } from './support/bank-e2e-app.js';
import { teardownTestApp } from './test-lifecycle.js';

const SUPPLIER = 'Sammel Lieferant GmbH';

describe('Bank reconciliation: one debit pays several bills (e2e, AUT-4617)', () => {
  let bankApp: Awaited<ReturnType<typeof startBankApp>>;
  let app: typeof bankApp.app;
  let prisma: typeof bankApp.prisma;
  let fixture: typeof bankApp.fixture;
  let admin: string;
  let accounting: string;
  let sales: string;
  let tenantId: string;
  const path = (id: string) => `/api/bank-reconciliation/transactions/${id}`;
  const day = new Date(new Date().toISOString().slice(0, 10));

  beforeAll(async () => {
    bankApp = await startBankApp('bank-collective');
    ({ app, prisma, fixture, admin, accounting, sales, tenantId } = bankApp);
  });

  afterAll(async () => teardownTestApp(app, bankApp.base));

  const vendor = async (name = SUPPLIER) =>
    (
      await prisma.vendor.create({
        data: {
          tenant_id: tenantId,
          name,
          email: `vendor-${randomUUID()}@example.com`,
          account_number: randomUUID().slice(0, 12),
        },
      })
    ).id;

  const bill = (
    vendorId: string,
    total: number,
    extra: Record<string, unknown> = {},
  ) => {
    const number = `SR-${randomUUID().slice(0, 8)}`;
    return prisma.purchaseInvoice.create({
      data: {
        tenant_id: tenantId,
        vendor_id: vendorId,
        invoice_number: number,
        vendor_invoice_number: `V-${number}`,
        status: 'POSTED',
        invoice_date: day,
        due_date: day,
        total_amount: total,
        ...extra,
      },
    });
  };

  const credit = (vendorId: string, amount: number) => {
    const number = `GS-${randomUUID().slice(0, 8)}`;
    return prisma.vendorCreditNote.create({
      data: {
        tenant_id: tenantId,
        vendor_id: vendorId,
        legal_entity_id: fixture.site.legal_entity_id,
        credit_number: number,
        credit_number_normalized: number.toLowerCase(),
        credit_date: day,
        total_amount: amount,
        remaining_amount: amount,
        tax_rate: 19,
        document_storage_bucket: 'b',
        document_storage_key: 'k',
        document_sha256: 's',
        document_filename: 'gs.pdf',
        document_content_type: 'application/pdf',
        document_size_bytes: 1,
      },
    });
  };

  const debit = async (amount: number, reference = 'Sammeleinzug') => {
    const transfer = await fixture.transfer(reference, amount, {
      name: SUPPLIER,
    });
    return prisma.bankTransaction.update({
      where: { id: transfer.id },
      data: { is_credit: false },
    });
  };

  type Bill = Awaited<ReturnType<typeof bill>>;
  type Credit = Awaited<ReturnType<typeof credit>>;
  const request_ = (
    transferId: string,
    vendorId: string,
    bills: Bill[],
    credits: Credit[] = [],
    extra: Record<string, unknown> = {},
    header = admin,
  ) =>
    request(app.getHttpServer())
      .post(`${path(transferId)}/confirm-collective`)
      .set('Authorization', header)
      .send({
        expectedVersion: 1,
        vendorId,
        bills: bills.map((b) => ({
          invoiceId: b.id,
          openAmount: b.total_amount.toFixed(2),
        })),
        credits: credits.map((c) => ({
          creditNoteId: c.id,
          remainingAmount: c.remaining_amount.toFixed(2),
        })),
        ...extra,
      });

  const paymentRows = (billIds: string[]) =>
    prisma.purchaseInvoicePayment.findMany({
      where: { tenant_id: tenantId, purchase_invoice_id: { in: billIds } },
    });
  const statuses = async (billIds: string[]) =>
    (
      await prisma.purchaseInvoice.findMany({
        where: { tenant_id: tenantId, id: { in: billIds } },
        select: { status: true },
      })
    ).map((row) => row.status);
  const remaining = async (id: string) =>
    (
      await prisma.vendorCreditNote.findFirstOrThrow({
        where: { tenant_id: tenantId, id },
      })
    ).remaining_amount.toFixed(2);
  const line = (id: string) =>
    prisma.bankTransaction.findFirstOrThrow({
      where: { tenant_id: tenantId, id },
    });

  async function collection() {
    const vendorId = await vendor();
    const bills: Bill[] = [];
    for (let i = 1; i <= 11; i += 1) {
      bills.push(await bill(vendorId, 100 + i));
    }
    const note = await credit(vendorId, 66);
    // 11 x 100 + (1..11) = 1166, less 66.
    const transfer = await debit(1100);
    return {
      vendorId,
      bills,
      note,
      transfer,
      ids: bills.map((b) => b.id),
    };
  }

  it('closes eleven bills and one credit in one step, and undo opens them all again', async () => {
    const { vendorId, bills, note, transfer, ids } = await collection();

    const options = await request(app.getHttpServer())
      .get(`${path(transfer.id)}/collective`)
      .set('Authorization', accounting)
      .expect(200);
    expect(options.body).toMatchObject({
      vendorId,
      preselection: 'DUE_DAY',
      canOverrideSkonto: false,
      credits: [{ creditNoteId: note.id, preselected: true }],
    });
    expect(
      options.body.bills.filter((b: { preselected: boolean }) => b.preselected),
    ).toHaveLength(11);

    const booked = await request_(
      transfer.id,
      vendorId,
      bills,
      [note],
      {},
      accounting,
    ).expect(200);
    expect(booked.body).toMatchObject({
      status: 'MATCHED',
      version: 2,
      unallocatedAmount: '0.00',
    });
    expect(await statuses(ids)).toEqual(Array(11).fill('PAID'));
    expect(await remaining(note.id)).toBe('0.00');
    expect((await line(transfer.id)).status).toBe('MATCHED');

    // The same request again books nothing twice.
    const count = (await paymentRows(ids)).length;
    await request_(transfer.id, vendorId, bills, [note]).expect(200);
    expect(await paymentRows(ids)).toHaveLength(count);

    const listed = await request(app.getHttpServer())
      .get('/api/bank-reconciliation/transactions')
      .query({ status: 'MATCHED', limit: 100 })
      .set('Authorization', admin)
      .expect(200);
    const rows: {
      id: string;
      allocated_amount: string;
      allocations: { id: string }[];
    }[] = listed.body.data;
    const row = rows.find(({ id }) => id === transfer.id)!;
    expect(row).toMatchObject({ allocated_amount: '1100.00' });

    // Undo from any allocation takes back the whole debit.
    await request(app.getHttpServer())
      .post(`${path(transfer.id)}/undo`)
      .set('Authorization', admin)
      .send({ expectedVersion: 2, allocationId: row.allocations[0].id })
      .expect(200);
    expect(await statuses(ids)).toEqual(Array(11).fill('POSTED'));
    expect(await remaining(note.id)).toBe('66.00');
    expect((await line(transfer.id)).status).toBe('UNMATCHED');
    expect((await paymentRows(ids)).every((p) => p.cancelled_at !== null)).toBe(
      true,
    );
  });

  it.each([
    { name: 'several bills', totals: [100, 200], credited: 0, amount: 300 },
    { name: 'one bill and a credit', totals: [100], credited: 10, amount: 90 },
  ])(
    'refuses to cancel a single payment of a debit over $name',
    async ({ totals, credited, amount }) => {
      const vendorId = await vendor();
      const bills: Bill[] = [];
      for (const total of totals) bills.push(await bill(vendorId, total));
      const credits = credited ? [await credit(vendorId, credited)] : [];
      const transfer = await debit(amount);
      await request_(transfer.id, vendorId, bills, credits).expect(200);

      const ids = bills.map((b) => b.id);
      for (const row of await paymentRows(ids)) {
        const refused = await request(app.getHttpServer())
          .patch(
            `/api/purchase-invoices/${row.purchase_invoice_id}/payments/${row.id}/cancel`,
          )
          .set('Authorization', admin)
          .send({ reason: 'Falsch erfasst' })
          .expect(400);
        expect(refused.body.code).toBe(
          'PURCHASE_PAYMENT_PART_OF_COLLECTIVE_DEBIT',
        );
      }
      expect(
        (await paymentRows(ids)).every((p) => p.cancelled_at === null),
      ).toBe(true);
      expect((await line(transfer.id)).status).toBe('MATCHED');
    },
  );

  it('refuses a sum that differs by 12.00 and books nothing', async () => {
    const vendorId = await vendor();
    const bills = [await bill(vendorId, 100), await bill(vendorId, 200)];
    const transfer = await debit(288);
    const refused = await request_(transfer.id, vendorId, bills).expect(409);
    expect(refused.body).toMatchObject({
      code: 'BANK_COLLECTIVE_SUM_MISMATCH',
      difference: '12.00',
    });
    expect(await paymentRows(bills.map((b) => b.id))).toHaveLength(0);
  });

  it('refuses a bill of another supplier or another company', async () => {
    const vendorId = await vendor();
    const own = await bill(vendorId, 100);
    const foreign = await bill(await vendor('Anderer Lieferant'), 50);
    const company = await prisma.legalEntity.create({
      data: {
        tenant_id: tenantId,
        name: 'Zweite Firma GmbH',
        country_iso: 'AT',
      },
    });
    const elsewhere = await bill(vendorId, 50, { legal_entity_id: company.id });
    const transfer = await debit(150);
    for (const other of [foreign, elsewhere]) {
      const refused = await request_(transfer.id, vendorId, [
        own,
        other,
      ]).expect(409);
      expect(refused.body).toMatchObject({
        code: 'BANK_COLLECTIVE_OTHER_PARTY',
        number: other.invoice_number,
      });
    }
    expect(await paymentRows([own.id, foreign.id, elsewhere.id])).toEqual([]);
  });

  it('books nothing when one bill was paid by somebody else in the meantime', async () => {
    const vendorId = await vendor();
    const bills = [await bill(vendorId, 100), await bill(vendorId, 200)];
    const note = await credit(vendorId, 10);
    const transfer = await debit(290);
    await request(app.getHttpServer())
      .patch(`/api/purchase-invoices/${bills[1].id}/pay`)
      .set('Authorization', admin)
      .send({ amount: 200 })
      .expect(200);
    const refused = await request_(transfer.id, vendorId, bills, [note]).expect(
      409,
    );
    expect(refused.body).toMatchObject({
      code: 'BANK_COLLECTIVE_BILL_CHANGED',
      number: bills[1].invoice_number,
    });
    expect(await paymentRows([bills[0].id])).toHaveLength(0);
    expect(await remaining(note.id)).toBe('10.00');
    expect((await line(transfer.id)).status).toBe('UNMATCHED');
  });

  it('takes a discount beyond the terms only with the override right and a note', async () => {
    const vendorId = await vendor();
    const invoice = await bill(vendorId, 100);
    const transfer = await debit(97);
    const withDiscount = (header: string, extra = {}) =>
      request_(transfer.id, vendorId, [invoice], [], {}, header).send({
        bills: [
          { invoiceId: invoice.id, openAmount: '100.00', discount: '3.00' },
        ],
        ...extra,
      });
    const refused = await withDiscount(accounting).expect(409);
    expect(refused.body.code).toBe('PURCHASE_PAYMENT_SKONTO_NOT_ALLOWED');
    await withDiscount(admin).expect(400);
    await withDiscount(admin, { skontoNote: 'Vereinbart' }).expect(200);
    const [payment] = await paymentRows([invoice.id]);
    expect(payment.discount_amount.toFixed(2)).toBe('3.00');
    expect(await statuses([invoice.id])).toEqual(['PAID']);
  });

  it('does not tick a held bill and books it only with a note (AUT-4911)', async () => {
    const vendorId = await vendor();
    const free = await bill(vendorId, 100);
    const held = await bill(vendorId, 200);
    await prisma.purchaseInvoiceHold.create({
      data: {
        tenant_id: tenantId,
        purchase_invoice_id: held.id,
        reason: 'WRONG_QUANTITY',
        amount: 50,
      },
    });
    const transfer = await debit(300);

    const options = await request(app.getHttpServer())
      .get(`${path(transfer.id)}/collective`)
      .query({ vendorId })
      .set('Authorization', accounting)
      .expect(200);
    expect(
      options.body.bills.find(
        (b: { invoiceId: string }) => b.invoiceId === held.id,
      ),
    ).toMatchObject({
      preselected: false,
      hold: { reason: 'WRONG_QUANTITY', payable_amount: '150.00' },
    });

    const refused = await request_(transfer.id, vendorId, [free, held]).expect(
      400,
    );
    expect(refused.body.code).toBe('PURCHASE_PAYMENT_BILL_HELD');
    expect(await paymentRows([free.id, held.id])).toEqual([]);

    await request_(transfer.id, vendorId, [free, held], [], {
      holdNote: 'Sammeleinzug des Lieferanten',
    }).expect(200);
    expect(await statuses([free.id, held.id])).toEqual(['PAID', 'PAID']);
    const despite = (await paymentRows([free.id, held.id])).map((row) => [
      row.purchase_invoice_id,
      row.despite_hold,
    ]);
    expect(Object.fromEntries(despite)).toEqual({
      [free.id]: false,
      [held.id]: true,
    });
  });

  it('refuses a member without reconciliation access (403)', async () => {
    const vendorId = await vendor();
    const invoice = await bill(vendorId, 100);
    const transfer = await debit(100);
    await request(app.getHttpServer())
      .get(`${path(transfer.id)}/collective`)
      .set('Authorization', sales)
      .expect(403);
    await request_(transfer.id, vendorId, [invoice], [], {}, sales).expect(403);
    expect(await paymentRows([invoice.id])).toHaveLength(0);
  });

  it('answers with empty lists when the supplier has no open bill', async () => {
    const transfer = await debit(5, 'nichts');
    const vendorId = await vendor('Ohne Rechnung');
    const found = await request(app.getHttpServer())
      .get(`${path(transfer.id)}/collective?vendorId=${vendorId}`)
      .set('Authorization', admin)
      .expect(200);
    expect(found.body).toMatchObject({ bills: [], credits: [] });
  });

  it('keeps an imported collection open although no single bill fits', async () => {
    await prisma.legalEntity.update({
      where: { id: fixture.site.legal_entity_id },
      data: { iban: fixture.receivingIban },
    });
    const vendorId = await vendor('Import Sammler KG');
    await bill(vendorId, 400);
    await bill(vendorId, 500);
    const file = `<?xml version="1.0" encoding="UTF-8"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt><Id>S-${randomUUID()}</Id><Acct><Id><IBAN>${fixture.receivingIban}</IBAN></Id></Acct><Ntry><Amt Ccy="EUR">880.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>${day.toISOString().slice(0, 10)}</Dt></BookgDt><AcctSvcrRef>${randomUUID().slice(0, 30)}</AcctSvcrRef><NtryDtls><TxDtls><RltdPties><Cdtr><Nm>Import Sammler KG</Nm></Cdtr></RltdPties><RmtInf><Ustrd>Einzug</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry></Stmt></BkToCstmrStmt></Document>`;
    await request(app.getHttpServer())
      .post('/api/bank-reconciliation/imports')
      .set('Authorization', admin)
      .attach('file', Buffer.from(file, 'utf8'), 'collect.xml')
      .expect(200);
    const row = await prisma.bankTransaction.findFirstOrThrow({
      where: { tenant_id: tenantId, amount: 880 },
    });
    expect(row.status).toBe('UNMATCHED');
  });
});
