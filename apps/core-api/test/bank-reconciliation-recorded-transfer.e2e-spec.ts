import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { sendWhileIssueHoldsSite } from './helpers/lock-order.js';
import { startBankApp } from './support/bank-recorded-transfer-app.js';
import type { bankFixture } from './support/bank-reconciliation-fixture.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Bank reconciliation: manually recorded transfer (AUT-2913, e2e)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let fixture: Awaited<ReturnType<typeof bankFixture>>;
  let admin: string;
  let sales: string;
  const path = (id: string) => `/api/bank-reconciliation/transactions/${id}`;

  beforeAll(async () => {
    ({ app, base, prisma, fixture, admin, sales } =
      await startBankApp('bank-recorded'));
  });

  afterAll(async () => teardownTestApp(app, base));

  const record = (invoiceId: string, amount: string) =>
    request(app.getHttpServer())
      .post(`/api/invoices/${invoiceId}/transfer-payments`)
      .set('Authorization', admin)
      .send({
        idempotencyKey: randomUUID(),
        bookingDate: viennaToday(),
        amount,
        reference: 'Überweisung',
      })
      .expect((res) => expect(res.status).toBeLessThan(300));

  const suggestions = (id: string) =>
    request(app.getHttpServer())
      .get(`${path(id)}/suggestions`)
      .set('Authorization', admin);

  const link = (id: string, paymentId: string, header = admin, version = 1) =>
    request(app.getHttpServer())
      .post(`${path(id)}/link-payment`)
      .set('Authorization', header)
      .send({ expectedVersion: version, paymentId });

  const confirm = (id: string, invoiceId: string, extra = {}) =>
    request(app.getHttpServer())
      .post(`${path(id)}/confirm`)
      .set('Authorization', admin)
      .send({ expectedVersion: 1, invoiceId, ...extra });

  const payments = (invoiceId: string) =>
    prisma.payment.findMany({
      where: { ...fixture.ownership, invoice_id: invoiceId },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        status: true,
        amount: true,
        bank_transaction_id: true,
      },
    });

  it('offers the recorded transfer, links it without booking again and unlinks only the connection', async () => {
    const invoice = await fixture.invoice('RE-LINK-1001');
    const transfer = await fixture.transfer('RE-LINK-1001');
    await record(invoice.id, '120.00');
    const [recorded] = await payments(invoice.id);

    const offered = await suggestions(transfer.id).expect(200);
    expect(offered.body.recordedTransfers).toEqual([
      expect.objectContaining({
        paymentId: recorded.id,
        invoiceNumber: 'RE-LINK-1001',
        amount: '120.00',
        transferDate: viennaToday(),
      }),
    ]);

    const linked = await link(transfer.id, recorded.id).expect(200);
    expect(linked.body).toMatchObject({
      status: 'MATCHED',
      unallocatedAmount: '0.00',
    });
    expect(await payments(invoice.id)).toEqual([
      expect.objectContaining({
        id: recorded.id,
        status: 'SETTLED',
        bank_transaction_id: transfer.id,
      }),
    ]);
    expect(
      (
        await prisma.invoice.findFirstOrThrow({
          where: { ...fixture.ownership, id: invoice.id },
        })
      ).status,
    ).toBe('PAID');

    const undone = await request(app.getHttpServer())
      .post(`${path(transfer.id)}/undo`)
      .set('Authorization', admin)
      .send({ expectedVersion: linked.body.version })
      .expect(200);
    expect(undone.body.status).toBe('UNMATCHED');
    expect(await payments(invoice.id)).toEqual([
      expect.objectContaining({
        id: recorded.id,
        status: 'SETTLED',
        bank_transaction_id: null,
      }),
    ]);
    expect(
      (
        await prisma.invoice.findFirstOrThrow({
          where: { ...fixture.ownership, id: invoice.id },
        })
      ).status,
    ).toBe('PAID');
  });

  it('confirms and links while an invoice is issued at the same site', async () => {
    const scope = {
      prisma: base,
      tenantPrisma: prisma,
      tenantId: fixture.ownership.tenant_id,
      siteId: fixture.site.id,
    };
    // Not the usual 120: a return debit in a later test must not find this payment.
    const matched = await fixture.invoice('RE-LINK-1006', 140);
    const credit = await fixture.transfer('RE-LINK-1006', 140);
    const confirmed = await sendWhileIssueHoldsSite(scope, () =>
      confirm(credit.id, matched.id),
    );
    expect(confirmed.status).toBe(200);
    expect(await payments(matched.id)).toHaveLength(1);

    const recordedInvoice = await fixture.invoice('RE-LINK-1007');
    const recordedCredit = await fixture.transfer('RE-LINK-1007');
    await record(recordedInvoice.id, '120.00');
    const [recorded] = await payments(recordedInvoice.id);
    const linked = await sendWhileIssueHoldsSite(scope, () =>
      link(recordedCredit.id, recorded.id),
    );
    expect(linked.status).toBe(200);
    expect((await payments(recordedInvoice.id))[0].bank_transaction_id).toBe(
      recordedCredit.id,
    );
  }, 45_000);

  it('asks for a deliberate decision before a second payment of the same amount', async () => {
    const invoice = await fixture.invoice('RE-LINK-1002', 300);
    const transfer = await fixture.transfer('RE-LINK-1002', 100);
    await record(invoice.id, '100.00');

    const refused = await confirm(transfer.id, invoice.id).expect(409);
    expect(refused.body.code).toBe('BANK_DUPLICATE_MANUAL_PAYMENT');
    expect(await payments(invoice.id)).toHaveLength(1);

    await confirm(transfer.id, invoice.id, {
      acknowledgeRecordedTransfer: true,
    }).expect(200);
    expect(await payments(invoice.id)).toHaveLength(2);
  });

  it('does not offer a recorded transfer of another amount and refuses to link it', async () => {
    const invoice = await fixture.invoice('RE-LINK-1003', 300);
    const transfer = await fixture.transfer('RE-LINK-1003', 100);
    await record(invoice.id, '50.00');
    const [recorded] = await payments(invoice.id);

    const offered = await suggestions(transfer.id).expect(200);
    expect(offered.body.recordedTransfers).toEqual([]);
    await link(transfer.id, recorded.id).expect(409);
    expect((await payments(invoice.id))[0].bank_transaction_id).toBeNull();
  });

  it('keeps the link route closed for roles without bank access', async () => {
    const invoice = await fixture.invoice('RE-LINK-1004');
    const transfer = await fixture.transfer('RE-LINK-1004');
    await record(invoice.id, '120.00');
    const [recorded] = await payments(invoice.id);
    await link(transfer.id, recorded.id, sales).expect(403);
    expect((await payments(invoice.id))[0].bank_transaction_id).toBeNull();
  });

  it('does not let a return debit take back a linked manual transfer (AUT-2912)', async () => {
    const invoice = await fixture.invoice('RE-LINK-1005');
    const transfer = await fixture.transfer('RE-LINK-1005');
    await record(invoice.id, '120.00');
    const [recorded] = await payments(invoice.id);
    await link(transfer.id, recorded.id).expect(200);
    const linked = await prisma.bankTransaction.findFirstOrThrow({
      where: { ...fixture.ownership, id: transfer.id },
    });
    const debit = await prisma.bankTransaction.create({
      data: {
        ...fixture.ownership,
        import_id: linked.import_id,
        receiving_iban: fixture.receivingIban,
        booking_date: fixture.date,
        amount: 120,
        currency: 'EUR',
        is_credit: false,
        is_return_debit: true,
        bank_ref: 'RETURN-RE-LINK-1005',
      },
    });

    const offered = await request(app.getHttpServer())
      .get(`${path(debit.id)}/return-suggestions`)
      .set('Authorization', admin)
      .expect(200);
    expect(offered.body.data).toEqual([]);
    await request(app.getHttpServer())
      .post(`${path(debit.id)}/confirm-return`)
      .set('Authorization', admin)
      .send({ originalTransactionId: transfer.id, expectedVersion: 1 })
      .expect(409);

    const [after] = await payments(invoice.id);
    expect(after).toMatchObject({
      status: 'SETTLED',
      bank_transaction_id: transfer.id,
    });
    expect(
      (
        await prisma.bankTransaction.findFirstOrThrow({
          where: { ...fixture.ownership, id: debit.id },
        })
      ).status,
    ).toBe('UNMATCHED');
  });
});
