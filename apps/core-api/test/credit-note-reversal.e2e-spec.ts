import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import {
  InvoiceStatus,
  PaymentMethod,
  PaymentStatus,
  TenantMemberRole,
} from '@prisma/client';
import request from 'supertest';
import { PdfStorage } from '../src/common/pdf/pdf-storage.js';
import { allocationRulesForProfile } from '../src/finance/accounting-export/accounting-export-allocation-rules.js';
import { loadAccountingExportCandidates } from '../src/finance/accounting-export/accounting-export-candidates.js';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import {
  setupAccountingInvoiceSuite,
  type AccountingInvoiceSuite,
} from './helpers/accounting-invoice-suite.js';
import { sendWhileDunningHoldsSettings } from './helpers/invoice-lock-order.js';
import { createRoleBearer, runInTestSession } from './helpers/role-session.js';
import { teardownTestApp } from './test-lifecycle.js';

// AUT-2954: "Storno der Gutschrift", the counter document of a credit note issued by mistake.
describe('Credit note reversal (e2e)', () => {
  let suite: AccountingInvoiceSuite;

  beforeAll(async () => {
    suite = await setupAccountingInvoiceSuite('aut2954');
  });

  afterAll(async () => {
    await teardownTestApp(suite.app);
  });

  const api = () => request(suite.app.getHttpServer());
  const as = (token: string) => ({
    get: (path: string) =>
      api().get(`/api${path}`).set('Authorization', `Bearer ${token}`),
    post: (path: string, body: object = {}) =>
      api()
        .post(`/api${path}`)
        .set('Authorization', `Bearer ${token}`)
        .send(body),
  });
  const accounting = () => as(suite.accountingToken);

  async function invoiceRow(invoiceId: string) {
    return suite.tenantPrisma.invoice.findFirstOrThrow({
      where: { id: invoiceId },
    });
  }

  /** Full credit note of the invoice, dated like the invoice itself so no clock is involved. */
  async function issueFullCredit(invoiceId: string) {
    const invoice = await invoiceRow(invoiceId);
    const draft = await as(suite.authToken)
      .post(`/invoices/${invoiceId}/credit-notes`, {
        date: invoice.date_day.toISOString().slice(0, 10),
        reason: 'Irrtum',
        mode: 'FULL',
      })
      .expect(201);
    const issued = await as(suite.authToken)
      .post(`/credit-notes/${draft.body.id}/finalize`, {
        expectedVersion: draft.body.version,
        idempotencyKey: randomUUID(),
      })
      .expect(201);
    return issued.body as {
      id: string;
      version: number;
      creditNumber: string;
      totalGross: string;
    };
  }

  async function creditedInvoice() {
    const invoice = await suite.createInvoice();
    const credit = await issueFullCredit(invoice.id);
    return { invoice, credit };
  }

  const reverse = (
    credit: { id: string; version: number },
    body: Record<string, unknown> = {},
    token = suite.accountingToken,
  ) =>
    as(token).post(`/credit-notes/${credit.id}/reversal`, {
      expectedVersion: credit.version,
      ...body,
    });

  const state = async (creditNoteId: string) =>
    (
      await accounting()
        .get(`/credit-notes/${creditNoteId}/reversal`)
        .expect(200)
    ).body as {
      blockedCode: string | null;
      paidOutAmount: string;
      earlierMonth: boolean;
    };

  const settlement = async (invoiceId: string) =>
    (await accounting().get(`/invoices/${invoiceId}/settlement`).expect(200))
      .body as { outstanding: string; invoiceCredit: string };

  it('reverses the whole credit note once, keeps it unchanged and restores the open item', async () => {
    const { invoice, credit } = await creditedInvoice();
    const orderId = (await invoiceRow(invoice.id)).workshop_order_id!;
    expect((await settlement(invoice.id)).outstanding).toBe('0.00');
    expect(await state(credit.id)).toEqual({
      blockedCode: null,
      paidOutAmount: '0.00',
      earlierMonth: false,
    });
    const before = await suite.tenantPrisma.creditNote.findFirstOrThrow({
      where: { id: credit.id },
    });

    const reversed = await reverse(credit).expect(201);

    const year = viennaToday().slice(0, 4);
    expect(reversed.body).toMatchObject({
      status: 'REVERSED',
      creditNumber: credit.creditNumber,
      reversalNumber: expect.stringMatching(
        new RegExp(`^ST-(GS|CN)\\d*-${year}-\\d{4}$`),
      ),
      reversalDate: viennaToday(),
    });
    const after = await suite.tenantPrisma.creditNote.findFirstOrThrow({
      where: { id: credit.id },
    });
    expect(after.snapshot).toEqual(before.snapshot);
    expect(after.reversal_snapshot).toMatchObject({
      credit_title: 'Storno der Gutschrift',
      reversed_credit_note: { number: credit.creditNumber },
      original_document: expect.objectContaining({ id: invoice.id }),
      total_gross: `-${credit.totalGross}`,
    });
    expect((await settlement(invoice.id)).outstanding).toBe(
      Number(invoice.total_gross).toFixed(2),
    );
    const restored = await invoiceRow(invoice.id);
    expect(restored.fully_credited_at).toBeNull();
    const order = await as(suite.authToken)
      .get(`/workshop/orders/${orderId}`)
      .expect(200);
    expect(order.body.invoice).toMatchObject({ id: invoice.id });

    const audit = await suite.tenantPrisma.auditLog.findMany({
      where: { entity_type: 'CreditNote', entity_id: credit.id },
      orderBy: [{ occurred_at: 'desc' }, { id: 'desc' }],
    });
    expect(
      audit.filter((entry) =>
        JSON.stringify(entry.diff).includes('"REVERSED"'),
      ),
    ).toEqual([
      expect.objectContaining({
        action: 'UPDATE',
        actor_user_id: expect.any(String),
        diff: expect.objectContaining({
          status: { before: 'FINALIZED', after: 'REVERSED' },
        }),
        after: expect.objectContaining({
          reversal_number: reversed.body.reversalNumber,
          reversal_date: viennaToday(),
        }),
      }),
    ]);

    const again = await reverse({
      id: credit.id,
      version: credit.version + 1,
    }).expect(409);
    expect(again.body.code).toBe('CREDIT_NOTE_ALREADY_REVERSED');
    expect((await state(credit.id)).blockedCode).toBe(
      'CREDIT_NOTE_ALREADY_REVERSED',
    );

    // The quantities are free again: the invoice can be credited correctly now.
    await issueFullCredit(invoice.id);
  });

  it('issues and reverses a credit note while a dunning approval holds the finance settings', async () => {
    const invoice = await suite.createInvoice();
    const scope = {
      prisma: suite.prisma,
      tenantPrisma: suite.tenantPrisma,
      tenantId: suite.tenant.tenantId,
      invoiceId: invoice.id,
    };
    const draft = await as(suite.authToken)
      .post(`/invoices/${invoice.id}/credit-notes`, {
        date: (await invoiceRow(invoice.id)).date_day
          .toISOString()
          .slice(0, 10),
        reason: 'Irrtum',
        mode: 'FULL',
      })
      .expect(201);

    const issued = await sendWhileDunningHoldsSettings(scope, () =>
      as(suite.authToken).post(`/credit-notes/${draft.body.id}/finalize`, {
        expectedVersion: draft.body.version,
        idempotencyKey: randomUUID(),
      }),
    );
    expect(issued.status).toBe(201);

    const reversed = await sendWhileDunningHoldsSettings(scope, () =>
      reverse(issued.body),
    );
    expect(reversed.status).toBe(201);
    expect(reversed.body.status).toBe('REVERSED');
  }, 45_000);

  it('says when the credit note is from an earlier month and dates the counter document today', async () => {
    const { credit } = await creditedInvoice();
    // 40 days before today is always an earlier calendar month.
    const earlier = new Date(`${viennaToday()}T00:00:00.000Z`);
    earlier.setUTCDate(earlier.getUTCDate() - 40);
    await suite.tenantPrisma.creditNote.update({
      where: { id: credit.id },
      data: { date: earlier },
    });
    expect((await state(credit.id)).earlierMonth).toBe(true);

    const reversed = await reverse(credit).expect(201);

    expect(reversed.body.reversalDate).toBe(viennaToday());
  });

  it('refuses a draft and a stale version', async () => {
    const invoice = await suite.createInvoice();
    const draft = await as(suite.authToken)
      .post(`/invoices/${invoice.id}/credit-notes`, {
        date: (await invoiceRow(invoice.id)).date_day
          .toISOString()
          .slice(0, 10),
        reason: 'Entwurf',
        mode: 'FULL',
      })
      .expect(201);
    const onDraft = await reverse(draft.body).expect(409);
    expect(onDraft.body.code).toBe('CREDIT_NOTE_NOT_REVERSIBLE');

    const { credit } = await creditedInvoice();
    await reverse({ id: credit.id, version: credit.version + 5 }).expect(409);
    expect((await state(credit.id)).blockedCode).toBeNull();
  });

  it('lets only admins and accounting reverse, and only inside the tenant', async () => {
    const { credit } = await creditedInvoice();
    const bearer = (role: TenantMemberRole) =>
      createRoleBearer(
        suite.app,
        suite.prisma,
        suite.tenant,
        suite.siteId,
        role,
      );

    const sales = await bearer(TenantMemberRole.SALES);
    await reverse(credit, {}, sales).expect(403);
    await as(sales).get(`/credit-notes/${credit.id}/reversal`).expect(200);

    const tech = await bearer(TenantMemberRole.TECH);
    await reverse(credit, {}, tech).expect(403);
    await as(tech).get(`/credit-notes/${credit.id}/reversal`).expect(403);
    await as(tech).get(`/credit-notes/${credit.id}/reversal/pdf`).expect(403);

    const other = await setupAccountingInvoiceSuite('aut2954-b');
    try {
      await request(other.app.getHttpServer())
        .post(`/api/credit-notes/${credit.id}/reversal`)
        .set('Authorization', `Bearer ${other.accountingToken}`)
        .send({ expectedVersion: credit.version })
        .expect(404);
      await request(other.app.getHttpServer())
        .get(`/api/credit-notes/${credit.id}/reversal/pdf`)
        .set('Authorization', `Bearer ${other.accountingToken}`)
        .expect(404);
    } finally {
      await teardownTestApp(other.app);
    }
    expect((await state(credit.id)).blockedCode).toBeNull();
  });

  it('asks for confirmation of the paid-out amount and leaves it open again', async () => {
    const invoice = await suite.createInvoice();
    const row = await invoiceRow(invoice.id);
    const gross = Number(invoice.total_gross).toFixed(2);
    await suite.tenantPrisma.payment.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        invoice_id: invoice.id,
        site_id: suite.siteId,
        legal_entity_id: row.legal_entity_id!,
        status: PaymentStatus.SETTLED,
        method: PaymentMethod.CASH,
        amount: gross,
        currency: 'EUR',
        idempotency_key: `paid:${randomUUID()}`,
        request_hash: 'paid-seed',
      },
    });
    await suite.tenantPrisma.invoice.update({
      where: { id: invoice.id },
      data: { status: InvoiceStatus.PAID },
    });
    const credit = await issueFullCredit(invoice.id);
    await accounting()
      .post(`/invoices/${invoice.id}/credit-payouts`, {
        idempotencyKey: randomUUID(),
        bookingDate: viennaToday(),
        amount: gross,
        reference: 'Rueckzahlung',
        payoutWay: 'BANK_TRANSFER',
        reason: 'Wunsch des Kunden',
      })
      .expect(201);
    expect((await state(credit.id)).paidOutAmount).toBe(gross);

    const refused = await reverse(credit).expect(409);
    expect(refused.body.code).toBe('CREDIT_NOTE_REVERSAL_PAYOUT_UNCONFIRMED');
    await reverse(credit, { confirmedPayoutAmount: '0.01' }).expect(409);
    await reverse(credit, { confirmedPayoutAmount: gross }).expect(201);

    expect(await settlement(invoice.id)).toMatchObject({
      outstanding: gross,
      invoiceCredit: '0.00',
    });
    // The invoice is open again, so the amount can be collected.
    expect((await invoiceRow(invoice.id)).status).toBe(InvoiceStatus.ISSUED);
    await accounting()
      .post(`/invoices/${invoice.id}/transfer-payments`, {
        idempotencyKey: randomUUID(),
        bookingDate: viennaToday(),
        amount: gross,
        reference: 'Nachzahlung',
      })
      .expect(201);
    expect((await invoiceRow(invoice.id)).status).toBe(InvoiceStatus.PAID);
  });

  it('is blocked once the reopened workshop order has been billed again', async () => {
    const { invoice, credit } = await creditedInvoice();
    const orderId = (await invoiceRow(invoice.id)).workshop_order_id!;
    await as(suite.authToken)
      .post('/invoices/drafts', { workshopOrderId: orderId })
      .expect(201);

    expect((await state(credit.id)).blockedCode).toBe(
      'CREDIT_NOTE_REVERSAL_ORDER_REBILLED',
    );
    const refused = await reverse(credit).expect(409);
    expect(refused.body.code).toBe('CREDIT_NOTE_REVERSAL_ORDER_REBILLED');
  });

  it('exports the counter document with the reversed sign of the credit note', async () => {
    const { invoice, credit } = await creditedInvoice();
    await reverse(credit).expect(201);
    const row = await invoiceRow(invoice.id);
    const stored = await suite.tenantPrisma.creditNote.findFirstOrThrow({
      where: { id: credit.id },
    });
    const today = new Date(`${viennaToday()}T00:00:00.000Z`);

    const candidates = await runInTestSession(suite.tenant, suite.siteId, () =>
      loadAccountingExportCandidates(
        suite.prisma,
        suite.tenant.tenantId,
        row.legal_entity_id!,
        stored.date < today ? stored.date : today,
        stored.date > today ? stored.date : today,
        allocationRulesForProfile('ACP-RZL-AT-EUR-1', {
          rzl: { steuercodes: { vat20: '20' } },
        }),
      ),
    );

    const original = candidates.find(
      (candidate) => candidate.number === credit.creditNumber,
    )!;
    const counter = candidates.find(
      (candidate) => candidate.number === stored.reversal_number,
    )!;
    expect(counter.kind).toBe('CREDIT_NOTE_REVERSAL');
    expect(original.blockers).toEqual([]);
    expect(original.grossTotal).toBe(`-${credit.totalGross}`);
    expect(counter.grossTotal).toBe(credit.totalGross);
    expect(counter.rows).toHaveLength(original.rows.length);
    expect(counter.rows.map((r) => [r.polarity, r.gross])).toEqual(
      original.rows.map((r) => [r.polarity === 'S' ? 'H' : 'S', r.gross]),
    );
  });

  it('serves the counter document as a PDF and has none before', async () => {
    const { credit } = await creditedInvoice();
    await accounting()
      .get(`/credit-notes/${credit.id}/reversal/pdf`)
      .expect(404);
    await reverse(credit).expect(201);

    const pdf = Buffer.from('%PDF-1.4 reversal');
    const storage = jest
      .spyOn(suite.app.get(PdfStorage), 'getPdfStream')
      .mockImplementation(async ({ key }) => ({
        bucket: 'e2e',
        key,
        stream: Readable.from(pdf),
        contentType: 'application/pdf',
        contentLength: pdf.byteLength,
      }));
    try {
      const response = await accounting()
        .get(`/credit-notes/${credit.id}/reversal/pdf`)
        .expect(200);
      expect(response.headers['content-type']).toContain('application/pdf');
      expect(response.headers['content-disposition']).toContain('ST-');
    } finally {
      storage.mockRestore();
    }
  });
});
