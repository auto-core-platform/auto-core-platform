import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { startBankApp } from './support/bank-recorded-transfer-app.js';
import type { bankFixture } from './support/bank-reconciliation-fixture.js';
import { teardownTestApp } from './test-lifecycle.js';

type Item = {
  transactionId: string;
  quality: string;
  version: number;
  amount: string;
  match: { invoiceId: string; invoiceNumber: string } | null;
};

describe('Bank reconciliation: match quality overview (AUT-2924, e2e)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let fixture: Awaited<ReturnType<typeof bankFixture>>;
  let admin: string;
  let sales: string;

  beforeAll(async () => {
    ({ app, base, prisma, fixture, admin, sales } =
      await startBankApp('bank-overview'));
  });

  afterAll(async () => teardownTestApp(app, base));

  const get = (url: string, header = admin) =>
    request(app.getHttpServer()).get(url).set('Authorization', header);
  const post = (url: string, body: object, header = admin) =>
    request(app.getHttpServer())
      .post(url)
      .set('Authorization', header)
      .send(body);
  const overview = async (query = '') => {
    const response = await get(
      `/api/bank-reconciliation/transactions/match-overview?${query}`,
    ).expect(200);
    return new Map(
      (response.body.data as Item[]).map((item) => [item.transactionId, item]),
    );
  };
  const confirm = (item: Item) =>
    post(
      `/api/bank-reconciliation/transactions/${item.transactionId}/confirm`,
      {
        expectedVersion: item.version,
        allocations: [
          { invoiceId: item.match!.invoiceId, amount: item.amount },
        ],
        source: 'RULES',
      },
    );
  const listIds = async (match: string) => {
    const response = await get(
      `/api/bank-reconciliation/transactions?status=UNMATCHED&includePartial=true&limit=100&match=${match}`,
    ).expect(200);
    return (response.body.data as { id: string }[]).map(({ id }) => id);
  };

  it('rates number + amount as unambiguous, weaker evidence as review, no evidence as none', async () => {
    const invoice = await fixture.invoice('RE-SURE-1');
    await fixture.invoice('RE-WEAK-1', 77);
    const sure = await fixture.transfer('Zahlung RE-SURE-1');
    const review = await fixture.transfer('ohne Nummer', 77);
    const none = await fixture.transfer('Miete', 9.99, { name: 'Fremd AG' });

    const items = await overview();

    expect(items.get(sure.id)).toMatchObject({
      quality: 'UNAMBIGUOUS',
      version: 1,
      amount: '120.00',
      match: { invoiceId: invoice.id, invoiceNumber: 'RE-SURE-1' },
    });
    expect(items.get(review.id)).toMatchObject({
      quality: 'REVIEW',
      match: null,
    });
    expect(items.get(none.id)).toMatchObject({ quality: 'NONE', match: null });
    expect(await listIds('UNAMBIGUOUS')).toContain(sure.id);
    expect(await listIds('UNAMBIGUOUS')).not.toContain(review.id);
    expect(await listIds('REVIEW')).toContain(review.id);
    expect(await listIds('NONE')).toContain(none.id);
  });

  it('asks for a review when a second invoice is equally good', async () => {
    await fixture.invoice('RE-TWIN-1', 55);
    await fixture.invoice('RE-TWIN-2', 55);
    const transfer = await fixture.transfer('RE-TWIN-1 RE-TWIN-2', 55);

    expect((await overview()).get(transfer.id)).toMatchObject({
      quality: 'REVIEW',
      match: null,
    });
  });

  it('asks for a review when two payments claim the same invoice', async () => {
    await fixture.invoice('RE-DOUBLE-1', 33);
    const first = await fixture.transfer('RE-DOUBLE-1', 33);
    const second = await fixture.transfer('RE-DOUBLE-1', 33);

    const items = await overview();

    expect(items.get(first.id)!.quality).toBe('REVIEW');
    expect(items.get(second.id)!.quality).toBe('REVIEW');
  });

  it('keeps the review when the filter hides the second claimant', async () => {
    await fixture.invoice('RE-HIDDEN-1', 34);
    const visible = await fixture.transfer('RE-HIDDEN-1 sichtbar', 34);
    const hidden = await fixture.transfer('RE-HIDDEN-1 versteckt', 34);
    const day = visible.booking_date.toISOString().slice(0, 10);
    const earlier = new Date(visible.booking_date);
    earlier.setUTCDate(earlier.getUTCDate() - 40);
    await prisma.bankTransaction.update({
      where: { id: hidden.id, tenant_id: fixture.ownership.tenant_id },
      data: { booking_date: earlier },
    });

    for (const query of [`dateFrom=${day}`, 'q=sichtbar']) {
      const items = await overview(query);
      expect(items.has(hidden.id)).toBe(false);
      expect(items.get(visible.id)).toMatchObject({
        quality: 'REVIEW',
        match: null,
      });
    }
  });

  it('asks for a review when the full amount is already recorded and the invoice is paid', async () => {
    const invoice = await fixture.invoice('RE-PAIDHAND-1', 61);
    await post(`/api/invoices/${invoice.id}/transfer-payments`, {
      idempotencyKey: randomUUID(),
      bookingDate: viennaToday(),
      amount: '61.00',
      reference: 'Überweisung',
    }).expect((res) => expect(res.status).toBeLessThan(300));
    const transfer = await fixture.transfer('RE-PAIDHAND-1', 61);

    expect((await overview()).get(transfer.id)).toMatchObject({
      quality: 'REVIEW',
      match: null,
    });
    expect(await listIds('REVIEW')).toContain(transfer.id);
  });

  it('asks for a review when the same amount is already recorded on the invoice', async () => {
    const invoice = await fixture.invoice('RE-RECORDED-1', 200);
    await post(`/api/invoices/${invoice.id}/transfer-payments`, {
      idempotencyKey: randomUUID(),
      bookingDate: viennaToday(),
      amount: '100.00',
      reference: 'Überweisung',
    }).expect((res) => expect(res.status).toBeLessThan(300));
    const transfer = await fixture.transfer('RE-RECORDED-1', 100);

    expect((await overview()).get(transfer.id)!.quality).toBe('REVIEW');
  });

  it('books each confirmed payment on its own: one failure leaves the others booked, all undoable', async () => {
    const good = await fixture.invoice('RE-BULK-1', 41);
    const bad = await fixture.invoice('RE-BULK-2', 42);
    const last = await fixture.invoice('RE-BULK-3', 43);
    const transfers = [
      await fixture.transfer('RE-BULK-1', 41),
      await fixture.transfer('RE-BULK-2', 42),
      await fixture.transfer('RE-BULK-3', 43),
    ];
    const before = await overview();
    const items = transfers.map(({ id }) => before.get(id)!);
    // The second invoice is paid between preview and booking.
    await prisma.invoice.update({
      where: { id: bad.id, tenant_id: fixture.ownership.tenant_id },
      data: { status: 'PAID' },
    });

    const statuses = [];
    for (const item of items) statuses.push((await confirm(item)).status);

    expect(statuses).toEqual([200, 409, 200]);
    const paid = () =>
      prisma.invoice.findMany({
        where: {
          tenant_id: fixture.ownership.tenant_id,
          id: { in: [good.id, last.id] },
        },
        select: { status: true },
      });
    expect((await paid()).map(({ status }) => status)).toEqual([
      'PAID',
      'PAID',
    ]);
    for (const item of [items[0], items[2]]) {
      await post(
        `/api/bank-reconciliation/transactions/${item.transactionId}/undo`,
        { expectedVersion: 2 },
      ).expect(200);
    }
    expect((await paid()).map(({ status }) => status)).toEqual([
      'ISSUED',
      'ISSUED',
    ]);
  });

  it('rates a supplier debit by the same rule', async () => {
    const tenantId = fixture.ownership.tenant_id;
    const vendor = await prisma.vendor.create({
      data: {
        tenant_id: tenantId,
        name: 'Teile Lieferant GmbH',
        email: `vendor-${randomUUID()}@example.com`,
        account_number: `7${Date.now().toString().slice(-8)}`,
      },
    });
    const day = new Date(viennaToday());
    const bill = await prisma.purchaseInvoice.create({
      data: {
        tenant_id: tenantId,
        vendor_id: vendor.id,
        invoice_number: 'ER-OVER-1',
        vendor_invoice_number: 'V-OVER-1',
        vendor_invoice_number_normalized: 'v-over-1',
        status: 'POSTED',
        invoice_date: day,
        due_date: day,
        total_amount: 88,
      },
    });
    const credit = await fixture.transfer('ER-OVER-1', 88);
    const debit = await prisma.bankTransaction.update({
      where: { id: credit.id, tenant_id: tenantId },
      data: { is_credit: false },
    });

    expect((await overview()).get(debit.id)).toMatchObject({
      quality: 'UNAMBIGUOUS',
      isCredit: false,
      match: { invoiceId: bill.id, invoiceNumber: 'ER-OVER-1' },
    });
  });

  it('rates a supplier debit only by the bills of its company', async () => {
    const tenantId = fixture.ownership.tenant_id;
    const other = await prisma.legalEntity.create({
      data: { tenant_id: tenantId, name: 'Other Company', country_iso: 'AT' },
    });
    const vendor = await prisma.vendor.create({
      data: { tenant_id: tenantId, name: 'Zwei Firmen Lieferant GmbH' },
    });
    const day = new Date(viennaToday());
    const bill = (number: string, legal_entity_id: string) =>
      prisma.purchaseInvoice.create({
        data: {
          tenant_id: tenantId,
          legal_entity_id,
          vendor_id: vendor.id,
          invoice_number: number,
          vendor_invoice_number: `V-${number}`,
          vendor_invoice_number_normalized: `v-${number.toLowerCase()}`,
          status: 'POSTED',
          invoice_date: day,
          due_date: day,
          total_amount: 91,
        },
      });
    const debit = async (reference: string) => {
      const transfer = await fixture.transfer(reference, 91);
      return prisma.bankTransaction.update({
        where: { id: transfer.id, tenant_id: tenantId },
        data: { is_credit: false },
      });
    };
    await bill('ER-FOREIGN-1', other.id);
    const foreign = await debit('ER-FOREIGN-1');

    const before = await overview();
    expect(before.get(foreign.id)).toMatchObject({
      quality: 'NONE',
      match: null,
    });

    const own = await bill('ER-OWN-1', fixture.ownership.legal_entity_id);
    const matching = await debit('ER-OWN-1');
    expect((await overview()).get(matching.id)).toMatchObject({
      quality: 'UNAMBIGUOUS',
      match: { invoiceId: own.id, invoiceNumber: 'ER-OWN-1' },
    });
  });

  it('rejects unknown match values and SALES, and never crosses tenants', async () => {
    await get(
      '/api/bank-reconciliation/transactions?status=UNMATCHED&match=ALL',
    ).expect(400);
    await get(
      '/api/bank-reconciliation/transactions/match-overview',
      sales,
    ).expect(403);

    const other = await startBankApp('bank-overview-other');
    const foreign = await other.fixture.transfer('RE-SURE-1');
    expect((await overview()).has(foreign.id)).toBe(false);
    await teardownTestApp(other.app, other.base);
  });
});
