import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { decodeDatevCsv } from '../src/finance/accounting-export/datev-csv.util.js';
import { DATEV_DATA_COLUMN_INDEX } from '../src/finance/accounting-export/datev-format.constants.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import {
  closeFinancePeriod,
  openAccountingExportFinancePeriod,
  seedDeAccountingExportProfile,
} from './accounting-export-test-utils.js';
import { startBankApp } from './support/bank-recorded-transfer-app.js';
import type { bankFixture } from './support/bank-reconciliation-fixture.js';
import { teardownTestApp } from './test-lifecycle.js';

const DEBTOR = '10000';
const BANK = '1200';
const CLEARING = '1360';
const NOT_EXPORTED = '/api/finance/accounting-export-not-exported';
const EXPORTS = '/api/finance/accounting-exports';

type Booking = {
  account: string;
  contra: string;
  side: string;
  amount: string;
  reference: string;
};

/** A day `monthsBack` months before the current one, so the whole scenario stays in the past; day 0 ends the month before. */
const pastDay = (monthsBack: number, day: number) => {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsBack, day),
  )
    .toISOString()
    .slice(0, 10);
};
// Invoices are issued first; a payment can be exported in one month and reversed in the next.
const INVOICE_DAY = pastDay(3, 1);
const EARLIER = 2;
const LATEST = 1;

const unquote = (value: string) => value.replace(/^"|"$/g, '');

/** The customer account balance of the file: debits (S) less credits (H). */
const balanceOf = (bookings: Booking[], reference?: string) =>
  bookings
    .filter(
      (row) =>
        row.account === DEBTOR &&
        (reference === undefined || row.reference === reference),
    )
    .reduce(
      (sum, row) =>
        sum + (row.side === 'S' ? 1 : -1) * Number(row.amount) * 100,
      0,
    ) / 100;

describe('Accounting export: customer bank payments (AUT-4531, e2e)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let fixture: Awaited<ReturnType<typeof bankFixture>>;
  let admin: string;
  let sales: string;
  let tenantId: string;
  let entityId: string;

  beforeAll(async () => {
    ({ app, base, prisma, fixture, admin, sales } =
      await startBankApp('aut4531'));
    tenantId = fixture.ownership.tenant_id;
    entityId = fixture.ownership.legal_entity_id;
  });

  afterAll(async () => teardownTestApp(app, base));

  beforeEach(async () => {
    await prisma.accountingExport.deleteMany({});
    // Each test starts with its own payments only.
    await prisma.payment.deleteMany({});
    await openAccountingExportFinancePeriod(prisma, tenantId);
  });

  const useProfile = (params: Record<string, string>) =>
    seedDeAccountingExportProfile(base, tenantId, entityId, {
      isEnabled: true,
      serializerParams: params,
    });
  const fromAcp = () =>
    useProfile({
      customerPaymentSource: 'ACP',
      customerPaymentAccount: BANK,
      customerOffsetAccount: CLEARING,
    });

  /** An issued invoice dated before the exported months, with a frozen customer account. */
  async function invoice(number: string, gross = 120) {
    const created = await fixture.invoice(number, gross);
    await prisma.invoice.update({
      where: { id: created.id },
      data: {
        date: new Date(`${INVOICE_DAY}T00:00:00.000Z`),
        items: {
          create: {
            tenant_id: tenantId,
            description: 'Brake Disc',
            quantity: 1,
            unit_price: gross,
            tax_rate: 20,
            accounting_snapshot: {
              revenueAccount: '8400',
              debtorAccount: DEBTOR,
              taxMode: 'STANDARD',
              taxRate: '20.00',
              countryIso: 'DE',
            },
          },
        },
      },
    });
    return created;
  }

  const post = (path: string, body: object) =>
    request(app.getHttpServer())
      .post(path)
      .set('Authorization', admin)
      .send(body)
      .expect((res) => expect(res.status).toBeLessThan(300));

  const pay = (
    invoiceId: string,
    amount: string,
    bookingDate = pastDay(EARLIER, 10),
  ) =>
    post(`/api/invoices/${invoiceId}/transfer-payments`, {
      idempotencyKey: randomUUID(),
      bookingDate,
      amount,
      reference: 'Transfer',
      // AUT-3327: a day in an earlier export period is before the invoice date.
      confirmWarnings: true,
    });

  const paymentOf = (invoiceId: string) =>
    prisma.payment.findFirstOrThrow({
      where: { tenant_id: tenantId, invoice_id: invoiceId },
    });

  /** Reverses through the API and dates the reversal into a past month. */
  async function reverse(invoiceId: string, on: string) {
    // The booking day of the payment must be open again for the reversal.
    await openAccountingExportFinancePeriod(prisma, tenantId);
    const payment = await paymentOf(invoiceId);
    await post(
      `/api/invoices/${invoiceId}/transfer-payments/${payment.id}/reverse`,
      { reason: 'Wrong invoice', reversalDate: on },
    );
    await prisma.payment.update({
      where: { id: payment.id },
      data: { reversed_at: new Date(`${on}T10:00:00.000Z`) },
    });
  }

  const period = (monthsBack: number) => ({
    legalEntityId: entityId,
    dateFrom: pastDay(monthsBack, 1),
    dateTo: pastDay(monthsBack - 1, 0),
  });

  async function preview(month = LATEST, token = admin) {
    await closeFinancePeriod(base, tenantId, pastDay(0, 0));
    return request(app.getHttpServer())
      .post(`${EXPORTS}/preview`)
      .set('Authorization', token)
      .send(period(month));
  }

  /** Writes the month and returns the booking lines of the DATEV file. */
  async function exportMonth(month: number): Promise<Booking[]> {
    const previewed = await preview(month);
    expect(previewed.body.blockers).toEqual([]);
    const generated = await post(EXPORTS, {
      ...period(month),
      previewHash: previewed.body.previewHash,
      profileVersion: previewed.body.profileVersion,
      idempotencyKey: randomUUID(),
      acknowledgeOverlap: true,
    });
    const file = await request(app.getHttpServer())
      .get(`${EXPORTS}/${generated.body.id}/download`)
      .set('Authorization', admin)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
    return decodeDatevCsv(file.body as Buffer)
      .trimEnd()
      .split('\r\n')
      .slice(2)
      .map((line) => {
        const fields = line.split(';');
        const at = (index: number) => unquote(fields[index]);
        return {
          account: at(DATEV_DATA_COLUMN_INDEX.KONTO),
          contra: at(DATEV_DATA_COLUMN_INDEX.GEGENKONTO),
          side: at(DATEV_DATA_COLUMN_INDEX.SOLL_HABEN),
          amount: at(DATEV_DATA_COLUMN_INDEX.UMSATZ).replace(',', '.'),
          reference: at(DATEV_DATA_COLUMN_INDEX.BELEGFELD_1),
        };
      });
  }

  it('AUT-4612: a reversal after the month was locked is exported in its own month, payment and reversal once each', async () => {
    await fromAcp();
    const paid = await invoice('RE-EXP-LOCKED');
    await pay(paid.id, '120.00');
    const booked = await exportMonth(EARLIER);
    // The month of the payment stays locked while it is reversed.
    await closeFinancePeriod(base, tenantId, pastDay(LATEST, 0));
    const payment = await paymentOf(paid.id);
    await post(
      `/api/invoices/${paid.id}/transfer-payments/${payment.id}/reverse`,
      { reason: 'Wrong invoice', reversalDate: pastDay(LATEST, 5) },
    );

    const countered = await exportMonth(LATEST);

    expect(booked).toHaveLength(1);
    expect(countered).toHaveLength(1);
    expect(countered[0]).toMatchObject({ reference: 'RE-EXP-LOCKED' });
    expect(balanceOf([...booked, ...countered])).toBe(0);
  });

  it('books one transfer for two invoices with both references, once, and clears each account', async () => {
    await fromAcp();
    const first = await invoice('RE-4531-1');
    const second = await invoice('RE-4531-2', 80);
    const transfer = await fixture.transfer('RE-4531-1 RE-4531-2', 200);
    await prisma.bankTransaction.update({
      where: { id: transfer.id },
      data: { booking_date: new Date(`${pastDay(LATEST, 10)}T00:00:00.000Z`) },
    });
    await post(`/api/bank-reconciliation/transactions/${transfer.id}/confirm`, {
      expectedVersion: 1,
      allocations: [
        { invoiceId: first.id, amount: '120.00' },
        { invoiceId: second.id, amount: '80.00' },
      ],
    });

    const bookings = await exportMonth(LATEST);

    // Invoice 120.00 (debit, exported with the invoice) less the payment leaves 0.00.
    expect(bookings).toEqual(
      expect.arrayContaining([
        {
          account: DEBTOR,
          contra: BANK,
          side: 'H',
          amount: '120.00',
          reference: 'RE-4531-1',
        },
        {
          account: DEBTOR,
          contra: BANK,
          side: 'H',
          amount: '80.00',
          reference: 'RE-4531-2',
        },
      ]),
    );
    expect(bookings).toHaveLength(2);
    expect(120 + balanceOf(bookings, 'RE-4531-1')).toBe(0);
    expect(-balanceOf(bookings)).toBe(200);
    // Written once: a second run of the same month has nothing left.
    expect((await preview()).body.rowCount).toBe(0);
  });

  it('books a credit refund and an offset once each', async () => {
    await fromAcp();
    const refunded = await invoice('RE-4531-3');
    const source = await invoice('RE-4531-4');
    const target = await invoice('RE-4531-5', 70);
    await pay(refunded.id, '120.00');
    await pay(source.id, '120.00');
    // Lowering the invoice after payment leaves 50.00 of customer credit.
    await prisma.invoice.updateMany({
      where: { id: { in: [refunded.id, source.id] } },
      data: { total_gross: 70 },
    });
    const credit = {
      bookingDate: pastDay(LATEST, 15),
      amount: '50.00',
    };
    await post(`/api/invoices/${refunded.id}/credit-payouts`, {
      ...credit,
      idempotencyKey: randomUUID(),
      reference: 'Refund',
      payoutWay: 'BANK_TRANSFER',
      reason: 'Customer request',
    });
    await post(`/api/invoices/${source.id}/credit-offsets`, {
      ...credit,
      idempotencyKey: randomUUID(),
      targetInvoiceId: target.id,
    });

    const bookings = await exportMonth(LATEST);

    expect(bookings).toHaveLength(3);
    expect(bookings).toEqual(
      expect.arrayContaining([
        {
          account: DEBTOR,
          contra: BANK,
          side: 'S',
          amount: '50.00',
          reference: 'RE-4531-3',
        },
        {
          account: DEBTOR,
          contra: CLEARING,
          side: 'S',
          amount: '50.00',
          reference: 'RE-4531-4',
        },
        {
          account: DEBTOR,
          contra: CLEARING,
          side: 'H',
          amount: '50.00',
          reference: 'RE-4531-5',
        },
      ]),
    );
  });

  it('writes a counter entry for a reversed payment, also after its booking was exported', async () => {
    await fromAcp();
    const paid = await invoice('RE-4531-6');
    await pay(paid.id, '120.00');
    const booked = await exportMonth(EARLIER);
    await reverse(paid.id, pastDay(LATEST, 5));

    const countered = await exportMonth(LATEST);

    expect(booked).toEqual([
      expect.objectContaining({ side: 'H', amount: '120.00' }),
    ]);
    expect(countered).toEqual([
      {
        account: DEBTOR,
        contra: BANK,
        side: 'S',
        amount: '120.00',
        reference: 'RE-4531-6',
      },
    ]);
    expect(balanceOf([...booked, ...countered])).toBe(0);
  });

  it('books a payment recorded after its month was exported in the month it was recorded', async () => {
    await fromAcp();
    const early = await invoice('RE-4531-11');
    await pay(early.id, '120.00');
    await exportMonth(EARLIER);
    // A reservation deposit: received in the exported month, credited when the car is invoiced later.
    await openAccountingExportFinancePeriod(prisma, tenantId);
    const sold = await invoice('RE-4531-12');
    await pay(sold.id, '120.00', pastDay(EARLIER, 20));
    await prisma.accountingExport.updateMany({
      where: { tenant_id: tenantId },
      data: { createdAt: new Date(`${pastDay(LATEST, 5)}T10:00:00.000Z`) },
    });
    await prisma.payment.updateMany({
      where: { tenant_id: tenantId, invoice_id: sold.id },
      data: { createdAt: new Date(`${pastDay(LATEST, 10)}T10:00:00.000Z`) },
    });

    expect((await preview(EARLIER)).body.rowCount).toBe(0);
    const bookings = await exportMonth(LATEST);

    expect(bookings).toEqual([
      expect.objectContaining({
        side: 'H',
        amount: '120.00',
        reference: 'RE-4531-12',
      }),
    ]);
    expect((await preview(LATEST)).body.rowCount).toBe(0);
  });

  it('counters an exported payment after the source changed to the bank statement', async () => {
    await fromAcp();
    const paid = await invoice('RE-4531-13');
    await pay(paid.id, '120.00');
    await exportMonth(EARLIER);
    await useProfile({
      customerPaymentSource: 'BANK_STATEMENT',
      customerOffsetAccount: CLEARING,
    });
    await reverse(paid.id, pastDay(LATEST, 5));

    expect(await exportMonth(LATEST)).toEqual([
      {
        account: DEBTOR,
        contra: BANK,
        side: 'S',
        amount: '120.00',
        reference: 'RE-4531-13',
      },
    ]);
  });

  it('leaves out a payment on an invoice that can never get a customer account, without blocking', async () => {
    await fromAcp();
    // Issued without a version-2 snapshot and without frozen accounts.
    const legacy = await fixture.invoice('RE-4531-14', 120);
    await prisma.invoice.update({
      where: { id: legacy.id },
      data: { date: new Date(`${INVOICE_DAY}T00:00:00.000Z`) },
    });
    await pay(legacy.id, '120.00', pastDay(LATEST, 10));

    const previewed = await preview();

    expect(previewed.body.blockers).toEqual([]);
    expect(previewed.body.leftOut.documents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'CUSTOMER_PAYMENT',
          number: 'RE-4531-14',
          code: 'LEGACY_DOCUMENT_UNSUPPORTED',
        }),
      ]),
    );
  });

  it('keeps register payments out of the file', async () => {
    await fromAcp();
    const paid = await invoice('RE-4531-7');
    for (const method of ['CASH', 'CARD'] as const) {
      await prisma.payment.create({
        data: {
          ...fixture.ownership,
          site_id: fixture.site.id,
          invoice_id: paid.id,
          status: 'SETTLED',
          method,
          amount: 60,
          currency: 'EUR',
          idempotency_key: randomUUID(),
          request_hash: 'register',
          createdAt: new Date(`${pastDay(LATEST, 10)}T10:00:00.000Z`),
        },
      });
    }

    const previewed = await preview();

    expect(previewed.body.rowCount).toBe(0);
    expect(previewed.body.blockers).toEqual([]);
  });

  it('blocks the first export with a bank payment until accounting chose where it comes from', async () => {
    await useProfile({ customerOffsetAccount: CLEARING });
    const paid = await invoice('RE-4531-8');
    await pay(paid.id, '120.00', pastDay(LATEST, 10));

    const previewed = await preview();

    expect(previewed.body.blockers).toEqual([
      expect.objectContaining({
        code: 'CUSTOMER_PAYMENT_SOURCE_MISSING',
        documentNumber: 'RE-4531-8',
      }),
    ]);
  });

  it('leaves bank payments to the bank statement but still books offsets', async () => {
    await useProfile({
      customerPaymentSource: 'BANK_STATEMENT',
      customerOffsetAccount: CLEARING,
    });
    const source = await invoice('RE-4531-9');
    const target = await invoice('RE-4531-10', 70);
    await pay(source.id, '120.00', pastDay(LATEST, 10));
    await prisma.invoice.update({
      where: { id: source.id },
      data: { total_gross: 70 },
    });
    await post(`/api/invoices/${source.id}/credit-offsets`, {
      idempotencyKey: randomUUID(),
      bookingDate: pastDay(LATEST, 15),
      amount: '50.00',
      targetInvoiceId: target.id,
    });

    const bookings = await exportMonth(LATEST);

    expect(bookings.map((row) => row.contra)).toEqual([CLEARING, CLEARING]);
    const missing = await request(app.getHttpServer())
      .get(NOT_EXPORTED)
      .set('Authorization', admin)
      .query(period(LATEST))
      .expect(200);
    expect(missing.body).toEqual([]);
  });

  it('refuses the preview for SALES', async () => {
    await fromAcp();

    expect((await preview(LATEST, sales)).status).toBe(403);
  });
});
