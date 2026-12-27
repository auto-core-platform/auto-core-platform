import { INestApplication } from '@nestjs/common';
import { InvoiceStatus, PaymentStatus, TenantMemberRole } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupAccountingInvoiceSuite } from './helpers/accounting-invoice-suite.js';
import { seedTenantLockDate } from './fiscal-lock-test-utils.js';
import { createRoleBearer } from './helpers/role-session.js';
import { createWorkshopInvoiceViaApi } from './helpers/workshop-invoice-factory.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

// AUT-2640: manual bank transfer on an issued, open invoice (no camt statement).
describe('Manual transfer payment (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantPrisma: PrismaService;
  let tenant: TestTenantResult;
  let authToken: string;
  let accountingToken: string;
  let siteId: string;
  let customerId: string;
  let vehicleId: string;

  beforeAll(async () => {
    ({
      app,
      prisma,
      tenant,
      tenantPrisma,
      authToken,
      accountingToken,
      siteId,
      customerId,
      vehicleId,
    } = await setupAccountingInvoiceSuite('aut2640'));
  });

  afterAll(async () => {
    await teardownTestApp(app);
  });

  const createWorkshopInvoice = (issue: boolean) =>
    createWorkshopInvoiceViaApi(app, authToken, {
      customerId,
      vehicleId,
      issue,
    });

  function today() {
    return viennaToday();
  }

  function dayAfterTomorrow() {
    const date = new Date(`${today()}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + 2);
    return date.toISOString().slice(0, 10);
  }

  function recordTransfer(
    invoiceId: string,
    body: Record<string, unknown>,
    token = accountingToken,
  ) {
    return request(app.getHttpServer())
      .post(`/api/invoices/${invoiceId}/transfer-payments`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        idempotencyKey: randomUUID(),
        bookingDate: today(),
        amount: '60.00',
        reference: 'Überweisung 12/2026',
        ...body,
      });
  }

  function reverseTransfer(
    invoiceId: string,
    paymentId: string,
    body: Record<string, unknown>,
    token = accountingToken,
  ) {
    return request(app.getHttpServer())
      .post(`/api/invoices/${invoiceId}/transfer-payments/${paymentId}/reverse`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  }

  async function settlement(invoiceId: string) {
    const res = await request(app.getHttpServer())
      .get(`/api/invoices/${invoiceId}/settlement`)
      .set('Authorization', `Bearer ${accountingToken}`)
      .expect(200);
    return res.body as {
      invoiceStatus: string;
      outstanding: string;
      bankPayments?: Array<{
        id: string;
        status: string;
        amount: string;
        manual: boolean;
        reference: string | null;
        bookingDate: string | null;
        reversalReason: string | null;
      }>;
    };
  }

  it('WHEN ACCOUNTING records a transfer up to the open amount THEN the open amount drops and the payment is listed as manual', async () => {
    const invoice = await createWorkshopInvoice(true);
    const before = await settlement(invoice.id);

    const res = await recordTransfer(invoice.id, { amount: '60.00' }).expect(
      201,
    );

    const outstanding = Number(before.outstanding) - 60;
    expect(Number(res.body.outstanding)).toBeCloseTo(outstanding, 2);
    expect(res.body.invoiceStatus).not.toBe('PAID');
    expect(res.body.bankPayments).toEqual([
      expect.objectContaining({
        status: 'SETTLED',
        amount: '60.00',
        manual: true,
        reference: 'Überweisung 12/2026',
        bookingDate: today(),
      }),
    ]);
  });

  it('WHEN the transfer settles the open amount exactly THEN the invoice is PAID and no RKSV receipt or number is created', async () => {
    const invoice = await createWorkshopInvoice(true);
    const before = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: invoice.id },
    });
    const { outstanding } = await settlement(invoice.id);

    const res = await recordTransfer(invoice.id, {
      amount: outstanding,
    }).expect(201);

    expect(res.body.invoiceStatus).toBe('PAID');
    expect(Number(res.body.outstanding)).toBe(0);
    const after = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: invoice.id },
    });
    expect(after.invoice_number).toBe(before.invoice_number);
    expect(after.status).toBe(InvoiceStatus.PAID);
    expect(
      await tenantPrisma.fiscalReceipt.count({
        where: { payment: { invoice_id: invoice.id } },
      }),
    ).toBe(0);
  });

  it('WHEN a manual transfer is reversed with a reason THEN the open amount rises again, the payment is REVERSED and both steps are audited', async () => {
    const invoice = await createWorkshopInvoice(true);
    const { outstanding } = await settlement(invoice.id);
    const recorded = await recordTransfer(invoice.id, {
      amount: outstanding,
    }).expect(201);
    const paymentId = (recorded.body.bankPayments as Array<{ id: string }>)[0]
      .id;

    const res = await reverseTransfer(invoice.id, paymentId, {
      reason: '  Falscher Betrag  ',
    }).expect(201);

    expect(Number(res.body.outstanding)).toBeCloseTo(Number(outstanding), 2);
    expect(res.body.invoiceStatus).not.toBe('PAID');
    expect(res.body.bankPayments).toEqual([
      expect.objectContaining({
        id: paymentId,
        status: 'REVERSED',
        manual: true,
        reversalReason: 'Falscher Betrag',
      }),
    ]);
    const audits = await tenantPrisma.auditLog.findMany({
      where: { entity_type: 'Payment', entity_id: paymentId },
      orderBy: { occurred_at: 'asc' },
    });
    expect(audits.map((row) => row.action)).toEqual(['CREATE', 'UPDATE']);
    expect(audits.every((row) => row.actor_user_id !== null)).toBe(true);
  });

  it.each(['', '   ', undefined])(
    'WHEN the reversal reason is %j THEN the API returns 400 and the payment stays booked',
    async (reason) => {
      const invoice = await createWorkshopInvoice(true);
      const recorded = await recordTransfer(invoice.id, {}).expect(201);
      const paymentId = (recorded.body.bankPayments as Array<{ id: string }>)[0]
        .id;

      await reverseTransfer(invoice.id, paymentId, { reason }).expect(400);

      const payment = await tenantPrisma.payment.findFirstOrThrow({
        where: { id: paymentId },
      });
      expect(payment.status).toBe(PaymentStatus.SETTLED);
    },
  );

  function daysAgo(days: number) {
    const date = new Date(`${today()}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() - days);
    return date.toISOString().slice(0, 10);
  }

  async function withLockDate(lockDay: string, run: () => Promise<void>) {
    await seedTenantLockDate(tenantPrisma, tenant.tenantId, new Date(lockDay));
    try {
      await run();
    } finally {
      await seedTenantLockDate(tenantPrisma, tenant.tenantId, null);
    }
  }

  it('WHEN the invoice is dated in a locked month but the booking day is open THEN the transfer is recorded and can be reversed (AUT-2907)', async () => {
    const invoice = await createWorkshopInvoice(true);
    await tenantPrisma.invoice.update({
      where: { id: invoice.id },
      data: { date: new Date(daysAgo(10)) },
    });
    await withLockDate(daysAgo(5), async () => {
      const recorded = await recordTransfer(invoice.id, {
        amount: '60.00',
      }).expect(201);
      const paymentId = (recorded.body.bankPayments as Array<{ id: string }>)[0]
        .id;
      await reverseTransfer(invoice.id, paymentId, {
        reason: 'Falscher Betrag',
      }).expect(201);
    });
  });

  it('WHEN the booking day is on or before the lock date THEN 422 FISCAL_PERIOD_LOCKED names the lock date and nothing is booked (AUT-2907)', async () => {
    const invoice = await createWorkshopInvoice(true);
    await withLockDate(daysAgo(2), async () => {
      const res = await recordTransfer(invoice.id, {
        bookingDate: daysAgo(2),
      }).expect(422);
      expect(res.body.code).toBe('FISCAL_PERIOD_LOCKED');
      expect(res.body.lockDay).toBe(daysAgo(2));
    });
    expect(
      await tenantPrisma.payment.count({ where: { invoice_id: invoice.id } }),
    ).toBe(0);
  });

  async function recordedOn(bookingDate: string) {
    const invoice = await createWorkshopInvoice(true);
    const recorded = await recordTransfer(invoice.id, {
      bookingDate,
      // AUT-3327: a day before the invoice date is asked back.
      confirmWarnings: true,
    }).expect(201);
    const paymentId = (recorded.body.bankPayments as Array<{ id: string }>)[0]
      .id;
    const stored = () =>
      tenantPrisma.payment.findFirstOrThrow({
        where: { id: paymentId },
        select: { status: true, transfer_date: true, reversed_on: true },
      });
    return { invoiceId: invoice.id, paymentId, stored };
  }

  it('WHEN the booking day of the payment is locked THEN the reversal is booked today and the transfer day stays (AUT-4612)', async () => {
    const { invoiceId, paymentId, stored } = await recordedOn(daysAgo(3));
    await withLockDate(daysAgo(3), async () => {
      await reverseTransfer(invoiceId, paymentId, {
        reason: 'Falscher Betrag',
      }).expect(201);
    });
    expect(await stored()).toEqual({
      status: PaymentStatus.REVERSED,
      transfer_date: new Date(daysAgo(3)),
      reversed_on: new Date(today()),
    });
  });

  it('WHEN an earlier open day after the transfer is entered THEN the reversal is booked on it (AUT-4612)', async () => {
    const { invoiceId, paymentId, stored } = await recordedOn(daysAgo(4));
    await reverseTransfer(invoiceId, paymentId, {
      reason: 'Falscher Betrag',
      reversalDate: daysAgo(2),
    }).expect(201);
    expect((await stored()).reversed_on).toEqual(new Date(daysAgo(2)));
  });

  it.each([
    ['locked', 3, 422, 'FISCAL_PERIOD_LOCKED'],
    ['before the transfer', 6, 400, 'REVERSAL_DATE_INVALID'],
    ['in the future', -2, 400, 'REVERSAL_DATE_INVALID'],
  ])(
    'WHEN the entered reversal day is %s THEN it is refused and nothing changes (AUT-4612)',
    async (_case, offset, status, code) => {
      const { invoiceId, paymentId, stored } = await recordedOn(daysAgo(5));
      await withLockDate(daysAgo(3), async () => {
        const res = await reverseTransfer(invoiceId, paymentId, {
          reason: 'Falscher Betrag',
          reversalDate: daysAgo(offset),
        }).expect(status);
        expect(res.body.code).toBe(code);
      });
      expect((await stored()).status).toBe(PaymentStatus.SETTLED);
    },
  );

  it('WHEN two users reverse the same transfer at the same time THEN there is one reversal (AUT-4612)', async () => {
    const { invoiceId, paymentId } = await recordedOn(today());
    const attempt = () =>
      reverseTransfer(invoiceId, paymentId, { reason: 'Falscher Betrag' });
    const results = await Promise.all([attempt(), attempt()]);
    expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
    expect(
      await tenantPrisma.auditLog.count({
        where: {
          entity_type: 'Payment',
          entity_id: paymentId,
          action: 'UPDATE',
        },
      }),
    ).toBe(1);
  });

  it('WHEN the amount exceeds the open amount THEN 409 with a code and nothing changes', async () => {
    const invoice = await createWorkshopInvoice(true);
    const before = await settlement(invoice.id);
    const tooMuch = (Number(before.outstanding) + 0.01).toFixed(2);

    const res = await recordTransfer(invoice.id, { amount: tooMuch }).expect(
      409,
    );

    expect(res.body.code).toBe('TRANSFER_AMOUNT_EXCEEDS_OUTSTANDING');
    const after = await settlement(invoice.id);
    expect(after.outstanding).toBe(before.outstanding);
    expect(after.bankPayments ?? []).toHaveLength(0);
  });

  it('WHEN the invoice is still a draft THEN 409 INVOICE_NOT_ISSUED', async () => {
    const draft = await createWorkshopInvoice(false);

    const res = await recordTransfer(draft.id, {}).expect(409);

    expect(res.body.code).toBe('INVOICE_NOT_ISSUED');
  });

  it('WHEN the invoice is already paid THEN 409 INVOICE_ALREADY_PAID and the payment state never changes', async () => {
    const invoice = await createWorkshopInvoice(true);
    const { outstanding } = await settlement(invoice.id);
    await recordTransfer(invoice.id, { amount: outstanding }).expect(201);

    const res = await recordTransfer(invoice.id, { amount: '1.00' }).expect(
      409,
    );

    expect(res.body.code).toBe('INVOICE_ALREADY_PAID');
    expect(
      await tenantPrisma.payment.count({ where: { invoice_id: invoice.id } }),
    ).toBe(1);
  });

  it('WHEN the date is in the future THEN 400 TRANSFER_DATE_IN_FUTURE', async () => {
    const invoice = await createWorkshopInvoice(true);

    const res = await recordTransfer(invoice.id, {
      bookingDate: dayAfterTomorrow(),
    }).expect(400);

    expect(res.body.code).toBe('TRANSFER_DATE_IN_FUTURE');
    expect(
      await tenantPrisma.payment.count({ where: { invoice_id: invoice.id } }),
    ).toBe(0);
  });

  it('WHEN the reference is longer than 140 characters THEN the API returns 400', async () => {
    const invoice = await createWorkshopInvoice(true);

    await recordTransfer(invoice.id, { reference: 'x'.repeat(141) }).expect(
      400,
    );
    await recordTransfer(invoice.id, { reference: 'x'.repeat(140) }).expect(
      201,
    );
  });

  it('WHEN the same idempotency key is sent twice THEN only one payment exists', async () => {
    const invoice = await createWorkshopInvoice(true);
    const idempotencyKey = randomUUID();

    await recordTransfer(invoice.id, { idempotencyKey }).expect(201);
    await recordTransfer(invoice.id, { idempotencyKey }).expect(201);

    expect(
      await tenantPrisma.payment.count({ where: { invoice_id: invoice.id } }),
    ).toBe(1);
  });

  it.each([TenantMemberRole.SALES, TenantMemberRole.TECH])(
    'WHEN %s records or reverses a transfer THEN the API returns 403',
    async (role) => {
      const invoice = await createWorkshopInvoice(true);
      const recorded = await recordTransfer(invoice.id, {}).expect(201);
      const paymentId = (recorded.body.bankPayments as Array<{ id: string }>)[0]
        .id;
      const token = await createRoleBearer(app, prisma, tenant, siteId, role);

      await recordTransfer(invoice.id, { amount: '1.00' }, token).expect(403);
      await reverseTransfer(
        invoice.id,
        paymentId,
        { reason: 'x' },
        token,
      ).expect(403);

      const payment = await tenantPrisma.payment.findFirstOrThrow({
        where: { id: paymentId },
      });
      expect(payment.status).toBe(PaymentStatus.SETTLED);
    },
  );

  it.each([
    ['a part payment', () => Promise.resolve('1.00')],
    [
      'the full open amount',
      async (invoiceId: string) => (await settlement(invoiceId)).outstanding,
    ],
  ])(
    'WHEN the same key arrives twice at once for %s THEN both get the booked result and one payment exists (AUT-4218)',
    async (_name, amountFor) => {
      const invoice = await createWorkshopInvoice(true);
      const body = {
        idempotencyKey: randomUUID(),
        amount: await amountFor(invoice.id),
      };

      const [first, second] = await Promise.all([
        recordTransfer(invoice.id, body),
        recordTransfer(invoice.id, body),
      ]);

      expect([first.status, second.status]).toEqual([201, 201]);
      expect(second.body.outstanding).toBe(first.body.outstanding);
      await expect(
        tenantPrisma.payment.count({ where: { invoice_id: invoice.id } }),
      ).resolves.toBe(1);
    },
  );

  it('WHEN OWNER (admin token) records a transfer THEN it is accepted', async () => {
    const invoice = await createWorkshopInvoice(true);

    await recordTransfer(invoice.id, {}, authToken).expect(201);
  });
});
