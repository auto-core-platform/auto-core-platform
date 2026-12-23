import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { waitForBlockedLock } from './helpers/pg-lock-wait.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';

const RUNS = 12;

describe('Create invoice while the sales order changes (AUT-3357)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let authToken: string;
  let customerId: string;

  beforeAll(async () => {
    app = await createE2eApp();
    const base = app.get<PrismaService>(PrismaService);
    const tenant = await createTestTenant(base);
    prisma = createTenantAwarePrisma(base, tenant.tenantId);
    authToken = createTestAuthToken(app.get(AuthService), tenant);
    await seedReadySellerAndAccountingProfile(prisma, tenant.tenantId);
    customerId = (await seedInvoiceReadyCustomer(prisma, tenant.tenantId)).id;
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  const send = (method: 'post' | 'patch' | 'put', url: string) =>
    request(app.getHttpServer())
      [method](url)
      .set('Authorization', `Bearer ${authToken}`);

  const line = (unitPrice: number) => ({
    description: 'Teil',
    quantity: 1,
    unit_price: unitPrice,
    tax_rate: 20,
  });

  async function createOrder() {
    const res = await send('post', '/api/sales-orders')
      .send({ customer_id: customerId, items: [line(100)] })
      .expect(201);
    return {
      id: res.body.id as string,
      lineId: res.body.items[0].id as string,
    };
  }

  async function readBoth(orderId: string) {
    const order = await prisma.salesOrder.findFirstOrThrow({
      where: { id: orderId },
      include: { items: true },
    });
    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { sales_order_id: orderId },
      include: { items: true },
    });
    return { order, invoice };
  }

  async function expectOrderAndDraftEqual(orderId: string) {
    const { order, invoice } = await readBoth(orderId);
    const lines = (rows: Array<{ quantity: unknown; unit_price: unknown }>) =>
      rows.map((row) => `${String(row.quantity)}x${String(row.unit_price)}`);
    expect(lines(invoice.items)).toEqual(lines(order.items));
    expect(Number(invoice.total_net)).toBe(Number(order.total_amount));
    return Number(order.total_amount);
  }

  it(`keeps order and draft equal when create-invoice and PATCH items run together (${RUNS} runs)`, async () => {
    for (let run = 0; run < RUNS; run += 1) {
      const { id, lineId } = await createOrder();

      const [invoiced, patched] = await Promise.all([
        send('post', `/api/sales-orders/${id}/create-invoice`),
        send('patch', `/api/sales-orders/${id}`).send({
          items: [{ id: lineId, ...line(500) }],
        }),
      ]);

      expect(invoiced.status).toBe(201);
      const total = await expectOrderAndDraftEqual(id);
      if (patched.status === 200) {
        expect(total).toBe(500);
      } else {
        // Either the pre-check or the check under the lock saw the invoice.
        expect(patched.status).toBe(409);
        expect([
          'SALES_ORDER_INVOICED_MEANWHILE',
          'SALES_ORDER_INVOICED_LOCKED',
        ]).toContain(patched.body.code);
        expect(total).toBe(100);
      }
    }
  });

  it('writes one draft when create-invoice is sent twice at once', async () => {
    const { id } = await createOrder();

    const responses = await Promise.all([
      send('post', `/api/sales-orders/${id}/create-invoice`),
      send('post', `/api/sales-orders/${id}/create-invoice`),
    ]);

    const [created, rejected] = responses.sort((a, b) => a.status - b.status);
    expect([created.status, rejected.status]).toEqual([201, 400]);
    expect(rejected.body).toMatchObject({
      code: 'SALES_ORDER_HAS_INVOICE',
      invoiceId: created.body.id,
    });
    await expectOrderAndDraftEqual(id);
  });

  it('saves a change that names the current order version', async () => {
    const { id, lineId } = await createOrder();
    const loaded = await prisma.salesOrder.findFirstOrThrow({ where: { id } });

    await send('patch', `/api/sales-orders/${id}`)
      .send({
        expectedUpdatedAt: loaded.updatedAt.toISOString(),
        items: [{ id: lineId, ...line(500) }],
      })
      .expect(200);
  });

  it(`finalizes while the order status advances, without a deadlock (${RUNS} runs)`, async () => {
    for (let run = 0; run < RUNS; run += 1) {
      const { id } = await createOrder();
      const draft = await send(
        'post',
        `/api/sales-orders/${id}/create-invoice`,
      ).expect(201);

      const [finalized, advanced] = await Promise.all([
        send('put', `/api/sales/invoices/${draft.body.id}/finalize`),
        send('patch', `/api/sales-orders/${id}`).send({
          status: 'IN_PROGRESS',
        }),
      ]);

      expect(finalized.status).toBe(200);
      // Saved first (200), lost the status guard (409), or read INVOICED (400).
      expect([200, 400, 409]).toContain(advanced.status);
    }
  });

  it('answers a change that waited behind create-invoice with its own error code', async () => {
    const { id, lineId } = await createOrder();
    let patching: Promise<request.Response> | undefined;

    const { site_id: siteId } = await prisma.salesOrder.findFirstOrThrow({
      where: { id },
    });

    // Hold the site, then the order row, like a running create-invoice, so the PATCH has to wait.
    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM sites WHERE id = ${siteId} FOR UPDATE`;
        await tx.salesOrder.updateMany({
          where: { id },
          data: { notes: 'locked' },
        });
        patching = send('patch', `/api/sales-orders/${id}`)
          .send({ items: [{ id: lineId, ...line(500) }] })
          .then((res) => res);
        await waitForBlockedLock(app.get<PrismaService>(PrismaService));
        const order = await tx.salesOrder.findFirstOrThrow({ where: { id } });
        const site = await tx.site.findFirstOrThrow({
          where: { id: order.site_id! },
        });
        await tx.invoice.create({
          data: {
            tenant_id: order.tenant_id,
            customer_id: order.customer_id,
            sales_order_id: id,
            site_id: site.id,
            legal_entity_id: site.legal_entity_id,
            currency: 'EUR',
            status: 'DRAFT',
            due_date: new Date(),
            total_net: 100,
            total_tax: 20,
            total_gross: 120,
          },
        });
      },
      { timeout: 10_000 },
    );

    const res = await patching!;
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('SALES_ORDER_INVOICED_MEANWHILE');
    const order = await prisma.salesOrder.findFirstOrThrow({ where: { id } });
    expect(Number(order.total_amount)).toBe(100);
  });
});
