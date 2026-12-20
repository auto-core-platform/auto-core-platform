import { INestApplication } from '@nestjs/common';
import {
  InvoiceStatus,
  PaymentMethod,
  PaymentStatus,
  TenantMemberRole,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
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

// AUT-2945: payout and offset of customer credit after a credit note / overpayment.
describe('Customer credit payout and offset (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantPrisma: PrismaService;
  let authService: AuthService;
  let tenant: TestTenantResult;
  let authToken: string;
  let accountingToken: string;
  let siteId: string;
  let customerId: string;
  let vehicleId: string;

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    prisma = app.get<PrismaService>(PrismaService);
    authService = app.get<AuthService>(AuthService);
    tenant = await createTestTenant(prisma, 'aut2945');
    tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    authToken = createTestAuthToken(authService, tenant);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    await seedReadySellerAndAccountingProfile(prisma, tenant.tenantId);
    accountingToken = await createRoleBearer(
      app,
      prisma,
      tenant,
      siteId,
      TenantMemberRole.ACCOUNTING,
    );
    const customer = await seedInvoiceReadyCustomer(prisma, tenant.tenantId);
    customerId = customer.id;
    const vehicle = await tenantPrisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        customer_id: customerId,
        make: 'VW',
        model: 'Golf',
        year: 2022,
        vin: `WVWZZZ1KZ6W${Date.now().toString().slice(-6)}`,
      },
    });
    vehicleId = vehicle.id;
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

  const CREDIT = 40;

  /** Issued invoice that the customer paid CREDIT beyond its gross: customer credit of 40,00. */
  async function overpaidInvoice() {
    const invoice = await createWorkshopInvoice(true);
    const row = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: invoice.id },
    });
    await tenantPrisma.payment.create({
      data: {
        tenant_id: tenant.tenantId,
        invoice_id: invoice.id,
        site_id: siteId,
        legal_entity_id: row.legal_entity_id!,
        status: PaymentStatus.SETTLED,
        method: PaymentMethod.CASH,
        amount: (Number(invoice.total_gross) + CREDIT).toFixed(2),
        currency: 'EUR',
        idempotency_key: `credit:${randomUUID()}`,
        request_hash: 'credit-seed',
      },
    });
    await tenantPrisma.invoice.update({
      where: { id: invoice.id },
      data: { status: InvoiceStatus.PAID },
    });
    return invoice;
  }

  const post = (
    path: string,
    body: Record<string, unknown>,
    token = accountingToken,
  ) =>
    request(app.getHttpServer())
      .post(`/api/invoices/${path}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const payout = (
    id: string,
    body: Record<string, unknown> = {},
    token = accountingToken,
  ) =>
    post(
      `${id}/credit-payouts`,
      {
        idempotencyKey: randomUUID(),
        bookingDate: today(),
        amount: '40.00',
        reference: 'Rueckzahlung',
        ...body,
      },
      token,
    );

  const offset = (
    id: string,
    targetInvoiceId: string,
    body: Record<string, unknown> = {},
    token = accountingToken,
  ) =>
    post(
      `${id}/credit-offsets`,
      {
        idempotencyKey: randomUUID(),
        bookingDate: today(),
        amount: '40.00',
        targetInvoiceId,
        ...body,
      },
      token,
    );

  async function settlement(invoiceId: string) {
    const res = await request(app.getHttpServer())
      .get(`/api/invoices/${invoiceId}/settlement`)
      .set('Authorization', `Bearer ${accountingToken}`)
      .expect(200);
    return res.body as {
      outstanding: string;
      invoiceCredit: string;
      invoiceStatus: string;
      bankPayments?: Array<{
        id: string;
        method: string;
        status: string;
        amount: string;
      }>;
    };
  }

  it('WHEN part of the credit is paid out THEN the credit drops by that amount and a rest stays', async () => {
    const invoice = await overpaidInvoice();
    expect((await settlement(invoice.id)).invoiceCredit).toBe('40.00');

    await payout(invoice.id, { amount: '15.00' }).expect(201);
    const after = await settlement(invoice.id);
    expect(after.invoiceCredit).toBe('25.00');
    expect(after.bankPayments).toEqual([
      expect.objectContaining({
        method: 'CREDIT_REFUND',
        amount: '-15.00',
        status: 'SETTLED',
      }),
    ]);
  });

  it('WHEN the full credit is paid out and paid out again THEN the second booking is refused (never below zero)', async () => {
    const invoice = await overpaidInvoice();
    await payout(invoice.id).expect(201);
    expect((await settlement(invoice.id)).invoiceCredit).toBe('0.00');

    const again = await payout(invoice.id, { amount: '0.01' }).expect(409);
    expect(again.body.code).toBe('CREDIT_NOT_AVAILABLE');
    await payout(invoice.id, { amount: '0.00' }).expect(400);
  });

  it('WHEN two payouts of the full credit run at the same time THEN exactly one is booked', async () => {
    const invoice = await overpaidInvoice();
    const results = await Promise.all([payout(invoice.id), payout(invoice.id)]);

    expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
    expect((await settlement(invoice.id)).invoiceCredit).toBe('0.00');
    expect(
      await tenantPrisma.payment.count({
        where: { invoice_id: invoice.id, method: PaymentMethod.CREDIT_REFUND },
      }),
    ).toBe(1);
  });

  it('WHEN the credit is offset against an open invoice THEN credit and open amount drop by the same amount, and a reversal restores both', async () => {
    const source = await overpaidInvoice();
    const target = await createWorkshopInvoice(true);
    const targetBefore = Number((await settlement(target.id)).outstanding);

    const candidates = await request(app.getHttpServer())
      .get(`/api/invoices/${source.id}/credit-offset-candidates`)
      .set('Authorization', `Bearer ${accountingToken}`)
      .expect(200);
    expect(candidates.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          invoiceId: target.id,
          suggestedAmount: '40.00',
        }),
      ]),
    );

    const done = await offset(source.id, target.id).expect(201);
    expect(done.body.invoiceCredit).toBe('0.00');
    expect(Number((await settlement(target.id)).outstanding)).toBeCloseTo(
      targetBefore - CREDIT,
      2,
    );

    const out = (done.body.bankPayments as Array<{ id: string }>)[0];
    await post(`${source.id}/credit-movements/${out.id}/reverse`, {
      reason: 'Irrtum',
    }).expect(201);
    expect((await settlement(source.id)).invoiceCredit).toBe('40.00');
    expect(Number((await settlement(target.id)).outstanding)).toBeCloseTo(
      targetBefore,
      2,
    );
  });

  it('WHEN the target belongs to another customer THEN the offset is refused', async () => {
    const source = await overpaidInvoice();
    const other = await seedInvoiceReadyCustomer(prisma, tenant.tenantId);
    const otherInvoice = await createWorkshopInvoice(true);
    await tenantPrisma.invoice.update({
      where: { id: otherInvoice.id },
      data: { customer_id: other.id },
    });

    const res = await offset(source.id, otherInvoice.id).expect(409);
    expect(res.body.code).toBe('CREDIT_OFFSET_TARGET_INVALID');
  });

  it('WHEN the booking date is in a locked period THEN payout is refused', async () => {
    const invoice = await overpaidInvoice();
    await seedTenantLockDate(
      prisma,
      tenant.tenantId,
      new Date(`${today()}T00:00:00Z`),
    );

    await payout(invoice.id).expect(422);
    await seedTenantLockDate(prisma, tenant.tenantId, null);
  });

  it.each([TenantMemberRole.SALES, TenantMemberRole.TECH])(
    'WHEN %s books or reverses credit THEN the API returns 403',
    async (role) => {
      const source = await overpaidInvoice();
      const target = await createWorkshopInvoice(true);
      const token = await createRoleBearer(app, prisma, tenant, siteId, role);

      await payout(source.id, {}, token).expect(403);
      await offset(source.id, target.id, {}, token).expect(403);
      await post(
        `${source.id}/credit-movements/${randomUUID()}/reverse`,
        { reason: 'x' },
        token,
      ).expect(403);
      await request(app.getHttpServer())
        .get(`/api/invoices/${source.id}/credit-offset-candidates`)
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
      expect(
        await tenantPrisma.payment.count({
          where: { invoice_id: source.id, method: PaymentMethod.CREDIT_REFUND },
        }),
      ).toBe(0);
    },
  );
});
