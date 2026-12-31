import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { createGlobalValidationPipe } from './../src/common/index.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createSiteMemberBearer,
  resolveTestMainSiteId,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { seedTenantLockDate } from './fiscal-lock-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';

describe('PurchaseInvoice payments (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let bearer: string;
  let techBearer: string;
  let accountingBearer: string;
  let vendorId: string;
  let counter = 0;

  const auth = (token: string) => `Bearer ${token}`;

  const DAY = 86_400_000;
  const dayOf = (offsetDays: number) =>
    new Date(Date.now() + offsetDays * DAY).toISOString().slice(0, 10);

  async function postedInvoice(
    total = 100,
    terms: { skontoPercent?: number; skontoDeadlineInDays?: number } = {},
  ) {
    counter += 1;
    return prisma.purchaseInvoice.create({
      data: {
        tenant_id: tenantId,
        vendor_id: vendorId,
        vendor_invoice_number: `PAY-${Date.now()}-${counter}`,
        status: 'POSTED',
        invoice_date: new Date(),
        due_date: new Date(),
        total_amount: total,
        ...(terms.skontoPercent !== undefined && {
          skonto_percent: terms.skontoPercent,
          skonto_deadline: new Date(
            `${dayOf(terms.skontoDeadlineInDays ?? 7)}T00:00:00.000Z`,
          ),
        }),
      },
    });
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    basePrisma = app.get(PrismaService);

    const tenant = await createTestTenant(basePrisma);
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    bearer = auth(createTestAuthToken(app.get(AuthService), tenant));
    techBearer = await createMemberBearer(
      basePrisma,
      app.get(AuthService),
      tenant,
      'TECH',
    );
    accountingBearer = await createSiteMemberBearer(
      basePrisma,
      app.get(AuthService),
      tenant,
      'ACCOUNTING',
      await resolveTestMainSiteId(basePrisma, tenant.tenantId),
    );
    const vendor = await prisma.vendor.create({
      data: {
        tenant_id: tenantId,
        name: 'Payment Vendor',
        email: `payment-vendor-${Date.now()}@example.com`,
        account_number: 'PAY123',
      },
    });
    vendorId = vendor.id;
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app);
  });

  it('records a partial payment, keeps the bill open and lists the rest', async () => {
    const invoice = await postedInvoice(100);

    const res = await request(app.getHttpServer())
      .patch(`/purchase-invoices/${invoice.id}/pay`)
      .set('Authorization', bearer)
      .send({ amount: 40, note: 'Anzahlung' })
      .expect(200);

    expect(res.body.status).toBe('POSTED');
    expect(res.body.paid_amount).toBe('40.00');
    expect(res.body.open_amount).toBe('60.00');
    expect(res.body.payments).toHaveLength(1);
    expect(res.body.payments[0].recorded_by_user).toBeTruthy();

    const list = await request(app.getHttpServer())
      .get('/purchase-invoices')
      .query({ status: 'POSTED', vendorId })
      .set('Authorization', bearer)
      .expect(200);
    const row = list.body.data.find((r: { id: string }) => r.id === invoice.id);
    expect(row.open_amount).toBe('60.00');
    expect(row.payments).toBeUndefined();
  });

  it('lists net and VAT of a bill in offset and cursor pages (AUT-2771)', async () => {
    const invoice = await postedInvoice(24);
    await prisma.purchaseInvoiceLine.create({
      data: {
        tenant_id: tenantId,
        purchase_invoice_id: invoice.id,
        description: 'Bremsscheibe',
        quantity: 2,
        unit_price: 10,
        tax_rate: 20,
        line_total: 24,
      },
    });

    const handshake = await request(app.getHttpServer())
      .post('/auth/scope-context')
      .set('Authorization', bearer)
      .expect(200);

    for (const query of [{}, { pagination: 'cursor' }]) {
      const list = await request(app.getHttpServer())
        .get('/purchase-invoices')
        .query({ status: 'POSTED', vendorId, ...query })
        .set('Authorization', bearer)
        .set(SCOPE_CONTEXT_HEADER, handshake.body.scopeContext as string)
        .expect(200);
      const row = list.body.data.find(
        (r: { id: string }) => r.id === invoice.id,
      );
      expect(row).toMatchObject({ net_amount: '20.00', tax_amount: '4.00' });
      expect(row.lines).toBeUndefined();
    }
  });

  describe('rounding to the document total (AUT-3265)', () => {
    const draftOf = async (documentTotal: number) => {
      counter += 1;
      const res = await request(app.getHttpServer())
        .post('/purchase-invoices')
        .set('Authorization', bearer)
        .send({
          vendorId,
          vendorInvoiceNumber: `RND-${Date.now()}-${counter}`,
          invoiceDate: dayOf(0),
          dueDate: dayOf(14),
          documentTotal,
          items: [
            { description: 'Teil', quantity: 1, unitPrice: 100, taxRate: 20 },
          ],
        })
        .expect(201);
      return res.body.id as string;
    };
    const post = (id: string) =>
      request(app.getHttpServer())
        .patch(`/purchase-invoices/${id}/post`)
        .set('Authorization', bearer)
        .send({ roundToDocumentTotal: true });

    it('rounds 120.00 to 119.99, is PAID after paying 119.99 and leaves the line out of a copy', async () => {
      const id = await draftOf(119.99);

      const posted = await post(id).expect(200);
      expect(Number(posted.body.total_amount)).toBe(119.99);
      expect(
        await prisma.purchaseInvoiceLine.findMany({
          where: { purchase_invoice_id: id, is_rounding: true },
        }),
      ).toEqual([expect.objectContaining({ tenant_id: tenantId })]);

      const paid = await request(app.getHttpServer())
        .patch(`/purchase-invoices/${id}/pay`)
        .set('Authorization', bearer)
        .send({ amount: 119.99 })
        .expect(200);
      expect(paid.body.status).toBe('PAID');
      expect(paid.body.open_amount).toBe('0.00');

      const copy = await request(app.getHttpServer())
        .patch(
          `/purchase-invoices/${id}/payments/${paid.body.payments[0].id}/cancel`,
        )
        .set('Authorization', bearer)
        .send({ reason: 'Test' })
        .expect(200)
        .then(() =>
          request(app.getHttpServer())
            .patch(`/purchase-invoices/${id}/cancel`)
            .set('Authorization', bearer)
            .send({ reason: 'Test' })
            .expect(200),
        )
        .then(() =>
          request(app.getHttpServer())
            .post(`/purchase-invoices/${id}/copy-as-draft`)
            .set('Authorization', bearer)
            .expect(201),
        );
      expect(Number(copy.body.total_amount)).toBe(120);
      expect(copy.body.lines).toHaveLength(1);
    });

    it('keeps the warning for a difference above 0.05', async () => {
      const id = await draftOf(119.94);

      const res = await post(id).expect(409);
      expect(res.body.code).toBe('PURCHASE_INVOICE_TOTAL_MISMATCH');
    });
  });

  it('marks the bill PAID when payment plus Skonto settles it', async () => {
    const invoice = await postedInvoice(100, { skontoPercent: 2 });

    const res = await request(app.getHttpServer())
      .patch(`/purchase-invoices/${invoice.id}/pay`)
      .set('Authorization', bearer)
      .send({ amount: 98, discountAmount: 2 })
      .expect(200);

    expect(res.body.status).toBe('PAID');
    expect(res.body.open_amount).toBe('0.00');
  });

  describe('integrity of payments (AUT-2573)', () => {
    const pay = (id: string, token: string, body: object) =>
      request(app.getHttpServer())
        .patch(`/purchase-invoices/${id}/pay`)
        .set('Authorization', token)
        .send(body);
    const statusOf = async (id: string) =>
      (await prisma.purchaseInvoice.findFirstOrThrow({ where: { id } })).status;

    it('rejects a Skonto above the rate (50 on 2 % of 100) with 409', async () => {
      const invoice = await postedInvoice(100, { skontoPercent: 2 });
      const res = await pay(invoice.id, accountingBearer, {
        amount: 50,
        discountAmount: 50,
      }).expect(409);
      expect(res.body.code).toBe('PURCHASE_PAYMENT_SKONTO_NOT_ALLOWED');
      expect(await statusOf(invoice.id)).toBe('POSTED');
    });

    it('accepts the maximum Skonto and rejects one cent more than the slack', async () => {
      const invoice = await postedInvoice(100, { skontoPercent: 2 });
      await pay(invoice.id, accountingBearer, {
        amount: 10,
        discountAmount: 2,
      }).expect(200);
      const over = await pay(invoice.id, accountingBearer, {
        amount: 10,
        discountAmount: 0.02,
      }).expect(409);
      expect(over.body.code).toBe('PURCHASE_PAYMENT_SKONTO_NOT_ALLOWED');
    });

    it('rejects Skonto after the Skonto deadline', async () => {
      const invoice = await postedInvoice(100, {
        skontoPercent: 2,
        skontoDeadlineInDays: -3,
      });
      const res = await pay(invoice.id, accountingBearer, {
        amount: 98,
        discountAmount: 2,
      }).expect(409);
      expect(res.body.code).toBe('PURCHASE_PAYMENT_SKONTO_NOT_ALLOWED');
    });

    it('lets OWNER deviate with a note and writes an audit entry; without note it is 400', async () => {
      const invoice = await postedInvoice(100, { skontoPercent: 2 });
      const noNote = await pay(invoice.id, bearer, {
        amount: 50,
        discountAmount: 50,
      }).expect(400);
      expect(noNote.body.code).toBe('PURCHASE_PAYMENT_SKONTO_NOTE_REQUIRED');

      const ok = await pay(invoice.id, bearer, {
        amount: 50,
        discountAmount: 50,
        note: 'Kulanz vereinbart',
      }).expect(200);
      expect(ok.body.status).toBe('PAID');
      const entries = await prisma.auditLog.findMany({
        where: {
          tenant_id: tenantId,
          entity_type: 'PurchaseInvoice',
          entity_id: invoice.id,
          source: 'purchase-invoice-payment-skonto-override',
        },
      });
      expect(entries).toHaveLength(1);
      expect(entries[0].actor_user_id).toBeTruthy();
      expect(JSON.stringify(entries[0].diff)).toContain('Kulanz vereinbart');
    });

    it('rejects amount 0 with Skonto equal to the open amount; the bill stays POSTED', async () => {
      const invoice = await postedInvoice(100, { skontoPercent: 100 });
      const res = await pay(invoice.id, bearer, {
        amount: 0,
        discountAmount: 100,
        note: 'x',
      }).expect(400);
      expect(res.body).toMatchObject({
        code: 'PURCHASE_PAYMENT_AMOUNT_INVALID',
      });
      expect(await statusOf(invoice.id)).toBe('POSTED');
      expect(
        await prisma.purchaseInvoicePayment.count({
          where: { purchase_invoice_id: invoice.id },
        }),
      ).toBe(0);
    });

    it('rejects pay {} without an amount on a positive bill', async () => {
      const invoice = await postedInvoice(100);
      for (const dto of [{}, { amount: null }]) {
        const res = await pay(invoice.id, bearer, dto).expect(400);
        expect(res.body).toMatchObject({
          code: 'PURCHASE_PAYMENT_AMOUNT_INVALID',
        });
      }
      expect(await statusOf(invoice.id)).toBe('POSTED');
    });

    it('rejects pay {} on a negative bill and never sets PAID', async () => {
      const invoice = await postedInvoice(-36);
      const res = await pay(invoice.id, bearer, {}).expect(400);
      expect(res.body).toMatchObject({
        code: 'PURCHASE_PAYMENT_AMOUNT_INVALID',
      });
      expect(await statusOf(invoice.id)).toBe('POSTED');
    });

    it('rejects a payment date before the invoice date, accepts the same day', async () => {
      const invoice = await postedInvoice(100);
      const before = await pay(invoice.id, bearer, {
        amount: 10,
        paidAt: dayOf(-1),
      }).expect(400);
      expect(before.body.code).toBe('PURCHASE_PAYMENT_DATE_INVALID');
      await pay(invoice.id, bearer, { amount: 10, paidAt: dayOf(0) }).expect(
        200,
      );
    });
  });

  it('cancels a payment with a reason and reopens the bill', async () => {
    const invoice = await postedInvoice(50);
    const paid = await request(app.getHttpServer())
      .patch(`/purchase-invoices/${invoice.id}/pay`)
      .set('Authorization', bearer)
      .send({ amount: 50 })
      .expect(200);
    expect(paid.body.status).toBe('PAID');

    const cancelled = await request(app.getHttpServer())
      .patch(
        `/purchase-invoices/${invoice.id}/payments/${paid.body.payments[0].id}/cancel`,
      )
      .set('Authorization', bearer)
      .send({ reason: 'Fehlbuchung' })
      .expect(200);

    expect(cancelled.body.status).toBe('POSTED');
    expect(cancelled.body.open_amount).toBe('50.00');
    expect(cancelled.body.payments[0].cancel_reason).toBe('Fehlbuchung');
    expect(cancelled.body.payments[0].cancelled_by_user).toBeTruthy();
  });

  it('rejects a payment above the open amount and a cancel without reason', async () => {
    const invoice = await postedInvoice(100);

    const tooMuch = await request(app.getHttpServer())
      .patch(`/purchase-invoices/${invoice.id}/pay`)
      .set('Authorization', bearer)
      .send({ amount: 100.01 })
      .expect(400);
    expect(tooMuch.body.code).toBe('PURCHASE_PAYMENT_EXCEEDS_OPEN_AMOUNT');

    await request(app.getHttpServer())
      .patch(`/purchase-invoices/${invoice.id}/payments/x/cancel`)
      .set('Authorization', bearer)
      .send({})
      .expect(400);
  });

  it('rejects invalid amount, date and blank cancel reason with own codes (AUT-2347)', async () => {
    const invoice = await postedInvoice(100);
    const pay = (body: object) =>
      request(app.getHttpServer())
        .patch(`/purchase-invoices/${invoice.id}/pay`)
        .set('Authorization', bearer)
        .send(body)
        .expect(400);

    expect((await pay({ amount: -5 })).body.code).toBe(
      'PURCHASE_PAYMENT_AMOUNT_INVALID',
    );
    expect((await pay({ amount: 10, paidAt: 'abc' })).body.code).toBe(
      'PURCHASE_PAYMENT_DATE_INVALID',
    );

    const paid = await request(app.getHttpServer())
      .patch(`/purchase-invoices/${invoice.id}/pay`)
      .set('Authorization', bearer)
      .send({ amount: 10 })
      .expect(200);
    const cancelUrl = `/purchase-invoices/${invoice.id}/payments/${paid.body.payments[0].id}/cancel`;
    for (const reason of ['', '   ']) {
      const res = await request(app.getHttpServer())
        .patch(cancelUrl)
        .set('Authorization', bearer)
        .send({ reason })
        .expect(400);
      expect(res.body.code).toBe('PURCHASE_PAYMENT_CANCEL_REASON_REQUIRED');
    }
    const after = await request(app.getHttpServer())
      .get(`/purchase-invoices/${invoice.id}`)
      .set('Authorization', bearer)
      .expect(200);
    expect(after.body.payments[0].cancelled_at).toBeNull();

    const ok = await request(app.getHttpServer())
      .patch(cancelUrl)
      .set('Authorization', bearer)
      .send({ reason: '  Fehlbuchung  ' })
      .expect(200);
    expect(ok.body.payments[0].cancel_reason).toBe('Fehlbuchung');
  });

  it('rejects payments on a bill that is already PAID', async () => {
    const invoice = await postedInvoice(10);
    await request(app.getHttpServer())
      .patch(`/purchase-invoices/${invoice.id}/pay`)
      .set('Authorization', bearer)
      .send({ amount: 10 })
      .expect(200);

    const again = await request(app.getHttpServer())
      .patch(`/purchase-invoices/${invoice.id}/pay`)
      .set('Authorization', bearer)
      .send({ amount: 10 })
      .expect(400);
    expect(again.body.code).toBe('PURCHASE_PAYMENT_INVOICE_NOT_PAYABLE');
  });

  it('returns 404 for an unknown payment', async () => {
    const invoice = await postedInvoice(10);
    await request(app.getHttpServer())
      .patch(
        `/purchase-invoices/${invoice.id}/payments/00000000-0000-4000-8000-000000000000/cancel`,
      )
      .set('Authorization', bearer)
      .send({ reason: 'x' })
      .expect(404);
  });

  describe('lock date (AUT-4614)', () => {
    // Books are closed up to ten days ago; the bill and its first payment are older than that.
    const LOCK_DAY = dayOf(-10);
    const atStartOfDay = (day: string) => new Date(`${day}T00:00:00.000Z`);
    beforeAll(async () => {
      await seedTenantLockDate(prisma, tenantId, atStartOfDay(LOCK_DAY));
    });

    afterAll(async () => {
      await seedTenantLockDate(prisma, tenantId, null);
    });

    async function oldBill() {
      const invoice = await postedInvoice(100);
      await prisma.purchaseInvoice.update({
        where: { id: invoice.id },
        data: { invoice_date: atStartOfDay(dayOf(-40)) },
      });
      return invoice;
    }

    const pay = (invoiceId: string, paidAt: string) =>
      request(app.getHttpServer())
        .patch(`/purchase-invoices/${invoiceId}/pay`)
        .set('Authorization', bearer)
        .send({ amount: 10, paidAt });

    it('refuses a payment on the lock day and accepts the day after', async () => {
      const invoice = await oldBill();

      const refused = await pay(invoice.id, LOCK_DAY).expect(422);
      expect(refused.body.code).toBe('FISCAL_PERIOD_LOCKED');
      expect(refused.body.lockDay).toBe(LOCK_DAY);
      expect(
        await prisma.purchaseInvoicePayment.count({
          where: { purchase_invoice_id: invoice.id },
        }),
      ).toBe(0);

      await pay(invoice.id, dayOf(-9)).expect(200);
    });

    it('cancels a payment of the locked period today, and not into the locked period', async () => {
      const invoice = await oldBill();
      const payment = await prisma.purchaseInvoicePayment.create({
        data: {
          tenant_id: tenantId,
          purchase_invoice_id: invoice.id,
          paid_at: atStartOfDay(dayOf(-20)),
          amount: 10,
        },
      });
      const cancel = (body: object) =>
        request(app.getHttpServer())
          .patch(
            `/purchase-invoices/${invoice.id}/payments/${payment.id}/cancel`,
          )
          .set('Authorization', bearer)
          .send({ reason: 'Fehlbuchung', ...body });

      const refused = await cancel({ cancelledOn: LOCK_DAY }).expect(422);
      expect(refused.body.code).toBe('FISCAL_PERIOD_LOCKED');

      const started = Date.now();
      const ok = await cancel({}).expect(200);
      const stored = ok.body.payments[0];
      // Dated now; the payment keeps its day, so the closed period stays as it was.
      expect(Date.parse(stored.cancelled_at)).toBeGreaterThanOrEqual(started);
      expect(stored.paid_at.slice(0, 10)).toBe(dayOf(-20));
    });
  });

  it('role matrix: TECH cannot record or cancel payments (403)', async () => {
    const invoice = await postedInvoice(10);
    await request(app.getHttpServer())
      .patch(`/purchase-invoices/${invoice.id}/pay`)
      .set('Authorization', techBearer)
      .send({})
      .expect(403);
    await request(app.getHttpServer())
      .patch(
        `/purchase-invoices/${invoice.id}/payments/00000000-0000-4000-8000-000000000000/cancel`,
      )
      .set('Authorization', techBearer)
      .send({ reason: 'x' })
      .expect(403);
  });
});
