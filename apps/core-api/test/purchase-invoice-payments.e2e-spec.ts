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
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('PurchaseInvoice payments (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let bearer: string;
  let techBearer: string;
  let vendorId: string;
  let counter = 0;

  const auth = (token: string) => `Bearer ${token}`;

  async function postedInvoice(total = 100) {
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

  it('marks the bill PAID when payment plus Skonto settles it', async () => {
    const invoice = await postedInvoice(100);

    const res = await request(app.getHttpServer())
      .patch(`/purchase-invoices/${invoice.id}/pay`)
      .set('Authorization', bearer)
      .send({ amount: 98, discountAmount: 2 })
      .expect(200);

    expect(res.body.status).toBe('PAID');
    expect(res.body.open_amount).toBe('0.00');
  });

  it('cancels a payment with a reason and reopens the bill', async () => {
    const invoice = await postedInvoice(50);
    const paid = await request(app.getHttpServer())
      .patch(`/purchase-invoices/${invoice.id}/pay`)
      .set('Authorization', bearer)
      .send({})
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
      .send({})
      .expect(200);

    const again = await request(app.getHttpServer())
      .patch(`/purchase-invoices/${invoice.id}/pay`)
      .set('Authorization', bearer)
      .send({})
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
