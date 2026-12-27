import { INestApplication } from '@nestjs/common';
import {
  InvoiceStatus,
  PaymentStatus,
  RksvMode,
  TenantMemberRole,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { seedTenantLockDate } from './fiscal-lock-test-utils.js';
import { setupAccountingInvoiceSuite } from './helpers/accounting-invoice-suite.js';
import { createRoleBearer } from './helpers/role-session.js';
import { createTestAuthToken, createTestTenant } from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

// AUT-3319: Storno of a cash/card payment that was settled in an external cash register.
describe('External settlement reversal (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantPrisma: PrismaService;
  let tenantId: string;
  let ownerToken: string;
  let accountingToken: string;
  let salesToken: string;
  let techToken: string;
  let otherTenantToken: string;
  let otherSiteToken: string;
  let createInvoice: Awaited<
    ReturnType<typeof setupAccountingInvoiceSuite>
  >['createInvoice'];

  beforeAll(async () => {
    const suite = await setupAccountingInvoiceSuite('aut3319');
    ({ app, prisma, tenantPrisma, accountingToken, createInvoice } = suite);
    tenantId = suite.tenant.tenantId;
    ownerToken = suite.authToken;
    salesToken = await createRoleBearer(
      app,
      prisma,
      suite.tenant,
      suite.siteId,
      TenantMemberRole.SALES,
    );
    techToken = await createRoleBearer(
      app,
      prisma,
      suite.tenant,
      suite.siteId,
      TenantMemberRole.TECH,
    );
    const otherTenant = await createTestTenant(prisma, 'aut3319b');
    otherTenantToken = createTestAuthToken(app.get(AuthService), otherTenant);
    const mainSite = await tenantPrisma.site.findFirstOrThrow({
      where: { id: suite.siteId, tenant_id: tenantId },
    });
    const otherSite = await tenantPrisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: mainSite.legal_entity_id,
        code: 'AUT3319',
        name: 'Second site',
        timezone: mainSite.timezone,
        holiday_country_iso: mainSite.holiday_country_iso,
        is_active: true,
      },
    });
    otherSiteToken = await createRoleBearer(
      app,
      prisma,
      suite.tenant,
      otherSite.id,
      TenantMemberRole.ADMIN,
    );
    await tenantPrisma.legalEntity.updateMany({
      where: { tenant_id: tenantId },
      data: { rksv_mode: RksvMode.REQUIRED_EXTERNAL_KASSE },
    });
  });

  afterAll(async () => {
    await teardownTestApp(app);
  });

  const settle = (invoiceId: string, method: 'CASH' | 'CARD') =>
    request(app.getHttpServer())
      .post(`/api/invoices/${invoiceId}/settlement`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        idempotencyKey: randomUUID(),
        method,
        externalReceiptNumber: `KB-${invoiceId}`.slice(0, 40),
        externalReceiptDate: viennaToday(),
      });

  const reverse = (
    invoiceId: string,
    paymentId: string,
    token = ownerToken,
    reason = ' Falsche Rechnung ',
  ) =>
    request(app.getHttpServer())
      .post(`/api/invoices/${invoiceId}/settlement/${paymentId}/reverse`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason });

  async function settledInvoice(method: 'CASH' | 'CARD' = 'CASH') {
    const invoice = await createInvoice();
    const res = await settle(invoice.id, method).expect(201);
    return {
      invoiceId: invoice.id,
      paymentId: (res.body as { payment: { id: string } }).payment.id,
    };
  }

  const paymentRow = (id: string) =>
    tenantPrisma.payment.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
    });

  const invoiceStatus = async (id: string) =>
    (
      await tenantPrisma.invoice.findFirstOrThrow({
        where: { id, tenant_id: tenantId },
      })
    ).status;

  it.each(['CASH', 'CARD'] as const)(
    'WHEN an external %s payment is reversed with a reason THEN the invoice is open again, reason and person stay visible and it can be recorded anew',
    async (method) => {
      const { invoiceId, paymentId } = await settledInvoice(method);
      const res = await reverse(invoiceId, paymentId).expect(201);

      expect(res.body).toMatchObject({
        invoiceStatus: InvoiceStatus.ISSUED,
        payment: null,
        bankPayments: [
          {
            id: paymentId,
            status: PaymentStatus.REVERSED,
            reference: `KB-${invoiceId}`,
            reversalReason: 'Falsche Rechnung',
            reversedByName: expect.any(String),
          },
        ],
      });
      expect(
        Number((res.body as { outstanding: string }).outstanding),
      ).toBeGreaterThan(0);
      const audit = await tenantPrisma.auditLog.findFirstOrThrow({
        where: {
          tenant_id: tenantId,
          entity_type: 'Payment',
          entity_id: paymentId,
        },
      });
      expect(audit.after).toMatchObject({
        source: 'EXTERNAL_SETTLEMENT',
        reversal_reason: 'Falsche Rechnung',
      });

      await settle(invoiceId, method).expect(201);
      expect(await invoiceStatus(invoiceId)).toBe(InvoiceStatus.PAID);
    },
  );

  it('WHEN the reason is blank, the payment is already reversed or unknown THEN nothing is reversed', async () => {
    const { invoiceId, paymentId } = await settledInvoice();
    await reverse(invoiceId, paymentId, ownerToken, '   ').expect(400);
    await reverse(invoiceId, randomUUID()).expect(404);
    await reverse(invoiceId, paymentId).expect(201);
    const again = await reverse(invoiceId, paymentId).expect(409);
    expect(again.body).toMatchObject({ code: 'SETTLEMENT_NOT_REVERSIBLE' });
  });

  it('WHEN the payment came from the ACP cash register (SETTLED) THEN the reversal is refused', async () => {
    const { invoiceId, paymentId } = await settledInvoice();
    await tenantPrisma.payment.updateMany({
      where: { id: paymentId, tenant_id: tenantId },
      data: { status: PaymentStatus.SETTLED },
    });
    const res = await reverse(invoiceId, paymentId).expect(409);
    expect(res.body).toMatchObject({ code: 'SETTLEMENT_NOT_REVERSIBLE' });
    expect(await invoiceStatus(invoiceId)).toBe(InvoiceStatus.PAID);
  });

  it.each([
    ['ACCOUNTING', () => accountingToken],
    ['SALES', () => salesToken],
    ['TECH', () => techToken],
  ])(
    'WHEN %s reverses THEN 403 and the payment stays',
    async (_role, token) => {
      const { invoiceId, paymentId } = await settledInvoice();
      await reverse(invoiceId, paymentId, token()).expect(403);
      expect((await paymentRow(paymentId)).status).toBe(
        PaymentStatus.SETTLED_EXTERNAL,
      );
    },
  );

  it('WHEN a sales member with the payment right reverses THEN 403 and the payment stays', async () => {
    const { invoiceId, paymentId } = await settledInvoice();
    const sales = { tenant_id: tenantId, role: TenantMemberRole.SALES };
    await tenantPrisma.tenantMember.updateMany({
      where: sales,
      data: { can_collect_payment: true },
    });
    try {
      await reverse(invoiceId, paymentId, salesToken).expect(403);
      expect((await paymentRow(paymentId)).status).toBe(
        PaymentStatus.SETTLED_EXTERNAL,
      );
    } finally {
      await tenantPrisma.tenantMember.updateMany({
        where: sales,
        data: { can_collect_payment: false },
      });
    }
  });

  it.each([
    ["another tenant's OWNER", () => otherTenantToken],
    ['an ADMIN of another site', () => otherSiteToken],
  ])('WHEN %s reverses THEN 404 and nothing changes', async (_who, token) => {
    const { invoiceId, paymentId } = await settledInvoice();
    await reverse(invoiceId, paymentId, token()).expect(404);
    expect((await paymentRow(paymentId)).status).toBe(
      PaymentStatus.SETTLED_EXTERNAL,
    );
    expect(await invoiceStatus(invoiceId)).toBe(InvoiceStatus.PAID);
  });

  it('WHEN the receipt day lies in a locked period THEN the reversal is refused', async () => {
    const { invoiceId, paymentId } = await settledInvoice();
    await seedTenantLockDate(tenantPrisma, tenantId, new Date(viennaToday()));
    try {
      const res = await reverse(invoiceId, paymentId).expect(422);
      expect(res.body).toMatchObject({ code: 'FISCAL_PERIOD_LOCKED' });
      expect((await paymentRow(paymentId)).status).toBe(
        PaymentStatus.SETTLED_EXTERNAL,
      );
    } finally {
      await seedTenantLockDate(tenantPrisma, tenantId, null);
    }
  });
});
