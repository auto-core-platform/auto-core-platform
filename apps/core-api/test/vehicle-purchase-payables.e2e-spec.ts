import { TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { GlobalExceptionFilter } from '../src/common/index.js';
import { stubFirebaseAdminAuthForCustomClaimsE2e } from './helpers/firebase-auth-e2e-mocks.js';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
  type VehicleStockSuite,
} from './helpers/vehicle-stock-suite.js';
import { closeFinancePeriod } from './accounting-export-test-utils.js';
import { createMemberBearer } from './tenant-test-utils.js';

const ROLES = ['SALES', 'TECH', 'ACCOUNTING'] as const;

/** AUT-4417: every received car has a payable with payment, offset and cancellation. */
describe('Vehicle purchase payables (e2e)', () => {
  let suite: VehicleStockSuite;
  const bearers = {} as Record<(typeof ROLES)[number], string>;
  // Same clock as the API: the payment day is never in the future.
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Vienna',
  }).format(new Date());

  beforeAll(async () => {
    stubFirebaseAdminAuthForCustomClaimsE2e();
    suite = await createVehicleStockSuite({
      configureApp: (app) => app.useGlobalFilters(new GlobalExceptionFilter()),
    });
    const { basePrisma, prisma, tenantId } = suite;
    const owner = await basePrisma.user.findFirstOrThrow({
      where: { firebaseUid: `e2e-user-${tenantId}` },
    });
    for (const role of ROLES) {
      bearers[role] = await createMemberBearer(
        basePrisma,
        suite.app.get(AuthService),
        {
          tenantId,
          firebaseUid: owner.firebaseUid ?? '',
          email: owner.email,
          role: TenantMemberRole.OWNER,
        },
        role,
      );
      const member = await basePrisma.user.findFirstOrThrow({
        where: { firebaseUid: `e2e-${role.toLowerCase()}-${tenantId}` },
      });
      await basePrisma.user.update({
        where: { id: member.id },
        data: { active_site_id: owner.active_site_id },
      });
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenantId,
          user_id: member.id,
          site_id: owner.active_site_id as string,
        },
      });
    }
  });

  afterAll(async () => {
    // Offsets book invoice payments, which must go before the tenant's invoices.
    const where = { tenant_id: suite.tenantId };
    await suite.prisma.vehiclePurchasePayment.deleteMany({ where });
    await suite.prisma.payment.deleteMany({ where });
    await disposeVehicleStockSuite(suite);
  });

  const http = () => suite.app.getHttpServer();
  const owner = () => `Bearer ${suite.authToken}`;
  const base = '/api/vehicle-purchase-payables';
  const detail = async (id: string, auth = owner()) =>
    (
      await request(http())
        .get(`${base}/${id}`)
        .set('Authorization', auth)
        .expect(200)
    ).body;
  const pay = (id: string, body: object, auth = owner()) =>
    request(http())
      .post(`${base}/${id}/payments`)
      .set('Authorization', auth)
      .send({ method: 'BANK_TRANSFER', paidAt: today, ...body });
  const cancelPayment = (id: string, paymentId: string) =>
    request(http())
      .post(`${base}/${id}/payments/${paymentId}/cancel`)
      .set('Authorization', owner())
      .send({ reason: 'Fehlbuchung' });
  const receive = async (
    tag: string,
    sellerType: 'VENDOR' | 'CUSTOMER',
    extra?: Record<string, unknown>,
  ) => {
    const { received } = await suite.createAndReceive({
      vin: vin(tag),
      sellerType,
      price: 1000,
      extra,
    });
    return received.id as string;
  };

  it('has no payables before a car is received', async () => {
    const res = await request(http())
      .get(base)
      .set('Authorization', owner())
      .expect(200);
    expect(res.body.data).toEqual([]);
    expect(res.body.summary).toMatchObject({
      open_count: 0,
      open_amount: '0.00',
    });
  });

  it('opens one payable per received purchase: private due at once, vendor after 30 days', async () => {
    const privateId = await receive('PAY01', 'CUSTOMER');
    const vendorId = await receive('PAY02', 'VENDOR');

    const privatePayable = await detail(privateId);
    expect(privatePayable).toMatchObject({
      status: 'OPEN',
      amount: '1000.00',
      open_amount: '1000.00',
      due_date: today,
      seller_name: 'Private Seller',
    });
    expect(privatePayable.methods).toContain('OFFSET');
    const due = new Date(`${today}T00:00:00.000Z`);
    due.setUTCDate(due.getUTCDate() + 30);
    const vendorPayable = await detail(vendorId);
    expect(vendorPayable.due_date).toBe(due.toISOString().slice(0, 10));
    expect(vendorPayable.methods).not.toContain('OFFSET');
  });

  it('takes part and full payments, refuses an overpayment and reopens on cancellation', async () => {
    const id = await receive('PAY03', 'VENDOR');
    await pay(id, { amount: 400 }).expect(201);
    const over = await pay(id, { amount: 600.01 }).expect(400);
    expect(over.body.code).toBe('VEHICLE_PAYABLE_AMOUNT_EXCEEDS_OPEN');
    const paid = (await pay(id, { amount: 600 }).expect(201)).body;
    expect(paid).toMatchObject({ status: 'PAID', open_amount: '0.00' });

    const reopened = (await cancelPayment(id, paid.payments[0].id).expect(201))
      .body;
    expect(reopened).toMatchObject({ status: 'OPEN', open_amount: '400.00' });
    const again = await cancelPayment(id, paid.payments[0].id).expect(400);
    expect(again.body.code).toBe('VEHICLE_PAYABLE_PAYMENT_ALREADY_CANCELLED');
  });

  it('books one of two parallel full payments', async () => {
    const id = await receive('PAY04', 'VENDOR');
    const results = await Promise.all([
      pay(id, { amount: 1000 }),
      pay(id, { amount: 1000 }),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([201, 400]);
    expect((await detail(id)).paid_amount).toBe('1000.00');
  });

  it('pays cash only with the receipt number', async () => {
    const id = await receive('PAY05', 'CUSTOMER');
    const missing = await pay(id, { amount: 10, method: 'CASH' }).expect(400);
    expect(missing.body.code).toBe('VEHICLE_PAYABLE_RECEIPT_REQUIRED');
    const res = await pay(id, {
      amount: 10,
      method: 'CASH',
      receiptNumber: 'B-1',
    }).expect(201);
    expect(res.body.payments[0].receipt_number).toBe('B-1');
  });

  it('offsets an open invoice of the same person partly and reopens it on cancellation', async () => {
    const { prisma, tenantId, legalEntityId, sellerCustomerId } = suite;
    const id = await receive('PAY06', 'CUSTOMER');
    const site = await prisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId, code: 'MAIN' },
    });
    const invoice = await prisma.invoice.create({
      data: {
        tenant_id: tenantId,
        site_id: site.id,
        legal_entity_id: legalEntityId,
        customer_id: sellerCustomerId,
        invoice_number: `RE-4417-${Date.now()}`,
        status: 'ISSUED',
        due_date: new Date(),
        total_net: 250,
        total_tax: 50,
        total_gross: 300,
      },
    });
    const open = await detail(id);
    expect(open.offset_invoices).toEqual([
      expect.objectContaining({ id: invoice.id, outstanding: '300.00' }),
    ]);
    const tooMuch = await pay(id, {
      method: 'OFFSET',
      invoiceId: invoice.id,
      amount: 301,
    }).expect(400);
    expect(tooMuch.body.code).toBe('VEHICLE_PAYABLE_OFFSET_TARGET_INVALID');

    const res = await pay(id, {
      method: 'OFFSET',
      invoiceId: invoice.id,
      amount: 300,
    }).expect(201);
    expect(res.body).toMatchObject({ status: 'OPEN', open_amount: '700.00' });
    const closed = await prisma.invoice.findFirstOrThrow({
      where: { id: invoice.id },
    });
    expect(closed.status).toBe('PAID');
    // The rest is paid out.
    const rest = await pay(id, { amount: 700 }).expect(201);
    expect(rest.body).toMatchObject({ status: 'PAID', open_amount: '0.00' });

    await cancelPayment(id, res.body.payments[0].id).expect(201);
    const reopened = await prisma.invoice.findFirstOrThrow({
      where: { id: invoice.id },
    });
    expect(reopened.status).toBe('ISSUED');
  });

  it('closes the payable when the purchase is cancelled and shows what to get back', async () => {
    const unpaid = await receive('PAY07', 'VENDOR');
    const paid = await receive('PAY08', 'VENDOR');
    await pay(paid, { amount: 250 }).expect(201);
    for (const id of [unpaid, paid]) {
      await request(http())
        .post(`/api/vehicle-purchases/${id}/reverse`)
        .set('Authorization', owner())
        .send({ reason: 'x' })
        .expect(201);
    }
    expect(await detail(unpaid)).toMatchObject({
      status: 'CANCELLED',
      open_amount: '0.00',
    });
    expect(await detail(paid)).toMatchObject({
      status: 'REFUND_DUE',
      refund_amount: '250.00',
    });
  });

  it('shows a purchase whose seller invoice is already a supplier bill as not open', async () => {
    const { prisma, tenantId, vendorId, legalEntityId } = suite;
    const id = await receive('PAY09', 'VENDOR', {
      seller_invoice_number: 'LR-4417',
    });
    await prisma.purchaseInvoice.create({
      data: {
        tenant_id: tenantId,
        vendor_id: vendorId,
        legal_entity_id: legalEntityId,
        vendor_invoice_number: 'LR-4417',
        invoice_date: new Date(),
        due_date: new Date(),
        total_amount: 1000,
        status: 'POSTED',
      },
    });
    expect(await detail(id)).toMatchObject({
      status: 'BOOKED_AS_BILL',
      open_amount: '0.00',
    });
  });

  it('refuses to post a supplier bill for a purchase already paid or exported', async () => {
    const { prisma, tenantId, vendorId, legalEntityId } = suite;
    const draftBill = (number: string) =>
      prisma.purchaseInvoice.create({
        data: {
          tenant_id: tenantId,
          vendor_id: vendorId,
          legal_entity_id: legalEntityId,
          vendor_invoice_number: number,
          invoice_date: new Date(),
          due_date: new Date(),
          total_amount: 1200,
          status: 'DRAFT',
          lines: {
            create: {
              tenant_id: tenantId,
              description: 'Fahrzeug',
              quantity: 1,
              unit_price: 1000,
              line_total: 1200,
            },
          },
        },
      });
    const post = (billId: string) =>
      request(http())
        .patch(`/api/purchase-invoices/${billId}/post`)
        .set('Authorization', owner());

    const paid = await receive('PAY13', 'VENDOR', {
      seller_invoice_number: 'LR-PAID',
    });
    await pay(paid, { amount: 1000 }).expect(201);
    const exported = await receive('PAY14', 'VENDOR', {
      seller_invoice_number: 'LR-EXPORTED',
    });
    await prisma.vehiclePurchase.update({
      where: { id: exported },
      data: { export_booked_at: new Date() },
    });

    for (const number of ['lr-paid', 'LR-EXPORTED']) {
      const res = await post((await draftBill(number)).id).expect(409);
      expect(res.body.code).toBe('PURCHASE_INVOICE_VEHICLE_PURCHASE_SETTLED');
    }
    expect((await detail(paid)).status).toBe('PAID');
  });

  it('gives accounting the payables only, and no one without the permission', async () => {
    const id = await receive('PAY10', 'VENDOR');
    const list = (auth: string) =>
      request(http()).get(base).set('Authorization', auth);
    const rows = await list(bearers.ACCOUNTING).expect(200);
    expect(JSON.stringify(rows.body)).not.toMatch(/purchase_price|cost/);
    // Reading follows supplier bills (back office); paying is administration and accounting only.
    await list(bearers.SALES).expect(200);
    // Accounting reads the payables, not the stock with its cost figures.
    await request(http())
      .get('/api/vehicle-stock')
      .set('Authorization', bearers.ACCOUNTING)
      .expect(403);
    await list(bearers.TECH).expect(403);
    await pay(id, { amount: 1 }, bearers.SALES).expect(403);
    await pay(id, { amount: 1 }, bearers.TECH).expect(403);
    await pay(id, { amount: 1 }, bearers.ACCOUNTING).expect(201);
  });

  it('keeps another tenant out', async () => {
    const id = await receive('PAY11', 'VENDOR');
    await request(http())
      .get(`${base}/${id}`)
      .set('Authorization', `Bearer ${suite.otherAuthToken}`)
      .expect(404);
  });

  // Last: moves the company to Germany and closes the period for the export.
  it('German sites pay without cash; the export needs its accounts and books a purchase exactly once', async () => {
    const { prisma, tenantId, legalEntityId } = suite;
    await prisma.legalEntity.update({
      where: { id: legalEntityId },
      data: { country_iso: 'DE' },
    });
    const id = await receive('PAY12', 'CUSTOMER');
    const methods = (await detail(id)).methods;
    expect(methods).toEqual(['BANK_TRANSFER', 'OFFSET']);
    const cash = await pay(id, {
      method: 'CASH',
      amount: 1,
      receiptNumber: 'B-2',
    }).expect(400);
    expect(cash.body.code).toBe('VEHICLE_PAYABLE_CASH_NOT_AVAILABLE');

    // The export books a numeric creditor account; the offset test's bare invoice cannot be exported.
    await prisma.vendor.updateMany({
      where: { tenant_id: tenantId },
      data: { account_number: '70001' },
    });
    const where = { tenant_id: tenantId };
    await prisma.vehiclePurchasePayment.deleteMany({
      where: { ...where, method: 'OFFSET' },
    });
    await prisma.payment.deleteMany({ where });
    await prisma.invoice.deleteMany({ where });
    const period = { legalEntityId, dateFrom: today, dateTo: today };
    await closeFinancePeriod(suite.basePrisma, tenantId, today);
    const call = (path: string, body: object) =>
      request(http())
        .post(`/api/finance/accounting-exports${path}`)
        .set('Authorization', owner())
        .send(body);
    const blockedCodes = async () => {
      const readiness = await request(http())
        .get('/api/finance/accounting-export-readiness')
        .query(period)
        .set('Authorization', owner());
      expect(readiness.status).toBe(200);
      return (
        readiness.body.data as { blockers: { code: string }[] }[]
      ).flatMap((row) => row.blockers.map((blocker) => blocker.code));
    };
    expect(await blockedCodes()).toEqual(
      expect.arrayContaining([
        'VEHICLE_STOCK_ACCOUNT_MISSING',
        'VEHICLE_SELLER_ACCOUNT_MISSING',
      ]),
    );

    await prisma.legalEntityAccountingProfile.updateMany({
      where: { tenant_id: tenantId, legal_entity_id: legalEntityId },
      data: {
        is_enabled: true,
        serializer_params: {
          vehiclePurchaseStockAccount: '3200',
          vehiclePurchaseSellerAccount: '70000',
        },
      },
    });
    expect(await blockedCodes()).not.toContain('VEHICLE_STOCK_ACCOUNT_MISSING');

    const preview = await call('/preview', period).expect(200);
    const generated = await call('', {
      ...period,
      previewHash: preview.body.previewHash,
      profileVersion: preview.body.profileVersion,
      idempotencyKey: `vehicle-${tenantId}`,
    });
    expect(generated.status).toBe(201);
    const booked = await prisma.vehiclePurchase.findFirstOrThrow({
      where: { id },
    });
    expect(booked.export_booked_at).not.toBeNull();
    const again = await call('/preview', period).expect(200);
    expect(again.body.documentCount).toBe(0);
    // Exported purchases are still there, not reported as cancelled since that run.
    expect(again.body.overlaps[0].changesSinceRun.cancelled).toEqual([]);
  });
});
