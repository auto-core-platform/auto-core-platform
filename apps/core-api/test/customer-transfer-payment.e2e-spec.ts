import { INestApplication } from '@nestjs/common';
import { InvoiceStatus, PaymentStatus, TenantMemberRole } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { seedTenantLockDate } from './fiscal-lock-test-utils.js';
import { setupAccountingInvoiceSuite } from './helpers/accounting-invoice-suite.js';
import { createRoleBearer } from './helpers/role-session.js';
import { createWorkshopInvoiceViaApi } from './helpers/workshop-invoice-factory.js';
import { seedInvoiceReadyCustomer } from './invoice-snapshot-v2-test-utils.js';
import type { TestTenantResult } from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

// AUT-4208: one bank transfer of a customer, split over several open invoices.
describe('Customer transfer over several invoices (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantPrisma: PrismaService;
  let tenant: TestTenantResult;
  let authToken: string;
  let accountingToken: string;
  let siteId: string;

  beforeAll(async () => {
    ({ app, prisma, tenant, tenantPrisma, authToken, accountingToken, siteId } =
      await setupAccountingInvoiceSuite('aut4208'));
  });

  afterAll(async () => {
    await teardownTestApp(app);
  });

  function daysFromToday(days: number) {
    const date = new Date(`${viennaToday()}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  }

  /** A customer of their own with one issued invoice per due offset, so tests do not share open items. */
  async function customerWithInvoices(dueOffsets: number[]) {
    const customer = await seedInvoiceReadyCustomer(prisma, tenant.tenantId);
    const vehicle = await tenantPrisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        customer_id: customer.id,
        make: 'VW',
        model: 'Golf',
        year: 2022,
        vin: `WVWZZZ1KZ6W${randomUUID().slice(0, 6)}`,
      },
    });
    const invoiceIds: string[] = [];
    for (const offset of dueOffsets) {
      const invoice = await createWorkshopInvoiceViaApi(app, authToken, {
        customerId: customer.id,
        vehicleId: vehicle.id,
        issue: true,
      });
      await tenantPrisma.invoice.update({
        where: { id: invoice.id },
        data: { due_date: new Date(daysFromToday(offset)) },
      });
      invoiceIds.push(invoice.id);
    }
    return { customerId: customer.id, invoiceIds };
  }

  async function settlement(invoiceId: string) {
    const res = await request(app.getHttpServer())
      .get(`/api/invoices/${invoiceId}/settlement`)
      .set('Authorization', `Bearer ${accountingToken}`)
      .expect(200);
    return res.body as {
      invoiceStatus: string;
      outstanding: string;
      bankPayments?: Array<{ id: string; status: string; amount: string }>;
    };
  }

  const outstandingOf = (invoiceIds: string[]) =>
    Promise.all(
      invoiceIds.map(async (id) => (await settlement(id)).outstanding),
    );

  const paymentCount = (invoiceIds: string[]) =>
    tenantPrisma.payment.count({ where: { invoice_id: { in: invoiceIds } } });

  function candidates(customerId: string, token = accountingToken) {
    return request(app.getHttpServer())
      .get(`/api/customers/${customerId}/transfer-payments/candidates`)
      .set('Authorization', `Bearer ${token}`);
  }

  function pay(
    customerId: string,
    allocations: Array<{ invoiceId: string; amount: string }>,
    body: Record<string, unknown> = {},
    token = accountingToken,
  ) {
    const total = allocations.reduce(
      (sum, allocation) => sum + Number(allocation.amount),
      0,
    );
    return request(app.getHttpServer())
      .post(`/api/customers/${customerId}/transfer-payments`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        idempotencyKey: randomUUID(),
        bookingDate: viennaToday(),
        amount: total.toFixed(2),
        reference: 'Sammelzahlung',
        allocations,
        ...body,
      });
  }

  it('WHEN one transfer is split over three invoices THEN each balance drops by its share and the fully paid ones are PAID', async () => {
    const { customerId, invoiceIds } = await customerWithInvoices([
      -30, -20, -10,
    ]);
    const [first, second, third] = invoiceIds;
    const [open1, open2, open3] = await outstandingOf(invoiceIds);

    const res = await pay(customerId, [
      { invoiceId: first, amount: open1 },
      { invoiceId: second, amount: open2 },
      { invoiceId: third, amount: '10.00' },
    ]).expect(201);

    expect([...res.body.invoiceIds].sort()).toEqual([...invoiceIds].sort());
    expect(await outstandingOf(invoiceIds)).toEqual([
      '0.00',
      '0.00',
      (Number(open3) - 10).toFixed(2),
    ]);
    const statuses = await Promise.all(
      invoiceIds.map(async (id) => (await settlement(id)).invoiceStatus),
    );
    expect(statuses.slice(0, 2)).toEqual(['PAID', 'PAID']);
    expect(statuses[2]).not.toBe('PAID');
    expect(
      await tenantPrisma.auditLog.count({
        where: {
          entity_type: 'Payment',
          entity_id: {
            in: (
              await tenantPrisma.payment.findMany({
                where: { invoice_id: { in: invoiceIds } },
                select: { id: true },
              })
            ).map((payment) => payment.id),
          },
        },
      }),
    ).toBe(3);
  });

  it('WHEN one share exceeds the open amount THEN 409 and no invoice gets a payment', async () => {
    const { customerId, invoiceIds } = await customerWithInvoices([-2, -1]);
    const [first, second] = invoiceIds;
    const [open1, open2] = await outstandingOf(invoiceIds);

    const res = await pay(customerId, [
      { invoiceId: first, amount: open1 },
      { invoiceId: second, amount: (Number(open2) + 0.01).toFixed(2) },
    ]).expect(409);

    expect(res.body.code).toBe('TRANSFER_AMOUNT_EXCEEDS_OUTSTANDING');
    expect(await paymentCount(invoiceIds)).toBe(0);
    expect(await outstandingOf(invoiceIds)).toEqual([open1, open2]);
    expect((await settlement(first)).invoiceStatus).not.toBe('PAID');
  });

  it('WHEN the shares do not add up to the amount, repeat an invoice or name an invoice of another customer THEN 400 and nothing is booked', async () => {
    const { customerId, invoiceIds } = await customerWithInvoices([-1]);
    const other = await customerWithInvoices([-1]);
    const share = { invoiceId: invoiceIds[0], amount: '10.00' };

    const mismatch = await pay(customerId, [share], {
      amount: '10.01',
    }).expect(400);
    expect(mismatch.body.code).toBe('TRANSFER_ALLOCATION_SUM_MISMATCH');
    const duplicate = await pay(customerId, [share, share]).expect(400);
    expect(duplicate.body.code).toBe('TRANSFER_ALLOCATION_INVALID');
    const foreign = await pay(customerId, [
      share,
      { invoiceId: other.invoiceIds[0], amount: '10.00' },
    ]).expect(400);
    expect(foreign.body.code).toBe('TRANSFER_ALLOCATION_INVALID');
    expect(await paymentCount([...invoiceIds, ...other.invoiceIds])).toBe(0);
  });

  it('WHEN the booking day is locked THEN 422 FISCAL_PERIOD_LOCKED and nothing is booked', async () => {
    const { customerId, invoiceIds } = await customerWithInvoices([-1]);
    await seedTenantLockDate(
      tenantPrisma,
      tenant.tenantId,
      new Date(daysFromToday(-2)),
    );
    try {
      const res = await pay(
        customerId,
        [{ invoiceId: invoiceIds[0], amount: '10.00' }],
        { bookingDate: daysFromToday(-2), confirmWarnings: true },
      ).expect(422);
      expect(res.body.code).toBe('FISCAL_PERIOD_LOCKED');
      expect(await paymentCount(invoiceIds)).toBe(0);
    } finally {
      await seedTenantLockDate(tenantPrisma, tenant.tenantId, null);
    }
  });

  it('WHEN the booking date is before the invoice date THEN it is asked back and booked once confirmed', async () => {
    const { customerId, invoiceIds } = await customerWithInvoices([-1]);
    const allocations = [{ invoiceId: invoiceIds[0], amount: '10.00' }];
    const bookingDate = daysFromToday(-3);

    const asked = await pay(customerId, allocations, { bookingDate }).expect(
      409,
    );
    expect(asked.body.code).toBe('PAYMENT_CONFIRMATION_REQUIRED');
    expect(await paymentCount(invoiceIds)).toBe(0);

    await pay(customerId, allocations, {
      bookingDate,
      confirmWarnings: true,
    }).expect(201);
    expect(await paymentCount(invoiceIds)).toBe(1);
  });

  it('WHEN the same key arrives twice at once THEN both succeed and every invoice is paid once; another body with that key is refused', async () => {
    const { customerId, invoiceIds } = await customerWithInvoices([-2, -1]);
    const allocations = (await outstandingOf(invoiceIds)).map((amount, i) => ({
      invoiceId: invoiceIds[i],
      amount,
    }));
    const body = { idempotencyKey: randomUUID() };

    const results = await Promise.all([
      pay(customerId, allocations, body),
      pay(customerId, allocations, body),
    ]);

    expect(results.map((res) => res.status)).toEqual([201, 201]);
    expect(await paymentCount(invoiceIds)).toBe(2);
    const reused = await pay(
      customerId,
      [{ invoiceId: invoiceIds[0], amount: '1.00' }],
      body,
    ).expect(409);
    expect(reused.body.code).toBe('IDEMPOTENCY_MISMATCH');
    expect(await paymentCount(invoiceIds)).toBe(2);
  });

  it('WHEN one share is reversed THEN only that invoice is open again', async () => {
    const { customerId, invoiceIds } = await customerWithInvoices([-2, -1]);
    const open = await outstandingOf(invoiceIds);
    await pay(
      customerId,
      invoiceIds.map((invoiceId, i) => ({ invoiceId, amount: open[i] })),
    ).expect(201);
    const [paymentId] = (await settlement(invoiceIds[0])).bankPayments!.map(
      (payment) => payment.id,
    );

    await request(app.getHttpServer())
      .post(
        `/api/invoices/${invoiceIds[0]}/transfer-payments/${paymentId}/reverse`,
      )
      .set('Authorization', `Bearer ${accountingToken}`)
      .send({ reason: 'Falsche Rechnung' })
      .expect(201);

    expect(await outstandingOf(invoiceIds)).toEqual([open[0], '0.00']);
    expect(
      (
        await tenantPrisma.payment.findMany({
          where: { invoice_id: { in: invoiceIds } },
          orderBy: { status: 'asc' },
          select: { status: true },
        })
      ).map((payment) => payment.status),
    ).toEqual(
      expect.arrayContaining([PaymentStatus.SETTLED, PaymentStatus.REVERSED]),
    );
  });

  it('WHEN the open invoices are asked for THEN they come oldest due first, without paid and draft ones', async () => {
    const { customerId, invoiceIds } = await customerWithInvoices([
      -5, -40, -20,
    ]);
    const [recent, oldest, paid] = invoiceIds;
    const paidOpen = (await settlement(paid)).outstanding;
    await pay(customerId, [{ invoiceId: paid, amount: paidOpen }]).expect(201);
    expect((await settlement(paid)).invoiceStatus).toBe(InvoiceStatus.PAID);

    const res = await candidates(customerId).expect(200);

    expect(
      (res.body.items as Array<{ invoiceId: string }>).map(
        (item) => item.invoiceId,
      ),
    ).toEqual([oldest, recent]);
    expect(res.body.items[0]).toEqual(
      expect.objectContaining({
        dueDate: daysFromToday(-40),
        outstanding: (await settlement(oldest)).outstanding,
      }),
    );
  });

  it('WHEN the customer is unknown THEN the API returns 404', async () => {
    await candidates(randomUUID()).expect(404);
    await pay(randomUUID(), [
      { invoiceId: randomUUID(), amount: '1.00' },
    ]).expect(404);
  });

  it.each([TenantMemberRole.SALES, TenantMemberRole.TECH])(
    'WHEN %s reads the open invoices or records a payment THEN the API returns 403',
    async (role) => {
      const { customerId, invoiceIds } = await customerWithInvoices([-1]);
      const token = await createRoleBearer(app, prisma, tenant, siteId, role);

      await candidates(customerId, token).expect(403);
      await pay(
        customerId,
        [{ invoiceId: invoiceIds[0], amount: '1.00' }],
        {},
        token,
      ).expect(403);

      expect(await paymentCount(invoiceIds)).toBe(0);
    },
  );
});
