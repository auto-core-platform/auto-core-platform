import { INestApplication } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { candidateSearch } from '../src/bank-reconciliation/bank-candidates.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  buildInvoiceListWhere,
  findInvoiceIdsByCompactNumber,
} from '../src/sales/invoice-list-cursor.js';
import {
  createSalesInvoiceSuite,
  disposeSalesInvoiceSuite,
} from './helpers/sales-invoice-suite.js';
import { createMemberBearer, createTestTenant } from './tenant-test-utils.js';

/** AUT-3333: an invoice without an order, carried by a hidden sales order. */
describe('Free invoice without an order (e2e, AUT-3333)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let authToken: string;
  let customerId: string;

  beforeAll(async () => {
    ({ app, basePrisma, prisma, tenantId, authToken, customerId } =
      await createSalesInvoiceSuite());
  });

  afterAll(async () => {
    await disposeSalesInvoiceSuite({ app, basePrisma, prisma, tenantId });
  });

  const api = () => request(app.getHttpServer());
  const auth = (req: request.Test, bearer = `Bearer ${authToken}`) =>
    req.set('Authorization', bearer);
  const create = (bearer?: string) =>
    auth(api().post('/api/sales/free-invoices'), bearer).send({ customerId });
  const carrierOf = async (invoiceId: string) =>
    (
      await prisma.invoice.findFirstOrThrow({
        where: { id: invoiceId },
        include: { sales_order: true },
      })
    ).sales_order!;

  it('WHEN a free invoice gets a line and is issued THEN it has a number and no order anywhere', async () => {
    const group = await prisma.revenueGroup.create({
      data: {
        tenant_id: tenantId,
        name: 'Sonstige Erlöse',
        tax_rate: 20,
        account_number: '4000',
      },
    });
    await prisma.financeSettings.upsert({
      where: { tenant_id: tenantId },
      update: { default_revenue_group_manual_id: group.id },
      create: {
        tenant_id: tenantId,
        fiscal_year_start_month: 1,
        next_invoice_number: 1,
        invoice_prefix: 'RE-{YYYY}-',
        next_sales_order_number: 1001,
        sales_order_prefix: 'SO-{YYYY}-',
        next_workshop_order_number: 1,
        workshop_order_prefix: 'WO-{YYYY}-',
        default_revenue_group_manual_id: group.id,
      },
    });
    // The accounting profile maps every revenue group of the tenant.
    const profile = await prisma.legalEntityAccountingProfile.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    await prisma.legalEntityAccountingProfile.update({
      where: { id: profile.id },
      data: {
        mapping_rules: [
          ...(profile.mapping_rules as Prisma.JsonArray),
          {
            sourceCategoryKey: `revenue_group:${group.id}`,
            sourceCategoryLabel: group.name,
            taxMode: 'STANDARD',
            taxRate: '20.00',
            revenueAccount: '4000',
            taxTreatment: 'automatic',
          },
        ],
      },
    });
    const created = await create().expect(201);
    const invoiceId = created.body.id as string;
    const carrier = await carrierOf(invoiceId);
    expect(carrier).toMatchObject({ invoice_only: true, tenant_id: tenantId });

    await auth(api().patch(`/api/sales/invoices/${invoiceId}`))
      .send({
        customerId,
        items: [
          {
            description: 'Stellplatzmiete',
            quantity: 1,
            unitPrice: 60,
            taxRate: 20,
          },
        ],
      })
      .expect(200);
    const issued = await auth(
      api().put(`/api/sales/invoices/${invoiceId}/finalize`),
    )
      .send({})
      .send({})
      .expect(200);

    expect(issued.body.invoice_number).toMatch(/^RE-/);
    expect(Number(issued.body.total_gross)).toBe(72);
    const line = await prisma.invoiceItem.findFirstOrThrow({
      where: { invoice_id: invoiceId },
    });
    expect(line.revenue_group_name).toBe('Sonstige Erlöse');

    const orders = await auth(api().get('/api/sales-orders')).expect(200);
    expect(JSON.stringify(orders.body)).not.toContain(carrier.id);
    const customer = await auth(
      api().get(`/api/customers/${customerId}`),
    ).expect(200);
    expect(JSON.stringify(customer.body.sales_orders ?? [])).not.toContain(
      carrier.id,
    );

    // The frozen document the PDF is rendered from names no order.
    const stored = await prisma.invoice.findFirstOrThrow({
      where: { id: invoiceId },
    });
    expect(JSON.stringify(stored.snapshot)).toContain('Stellplatzmiete');
    expect(JSON.stringify(stored.snapshot)).not.toContain(carrier.order_number);
    await auth(api().post(`/api/invoices/${invoiceId}/pdf`)).expect(201);
  });

  it('WHEN a part of the hidden order number is searched THEN the free invoice is not found', async () => {
    const invoiceId = (await create().expect(201)).body.id as string;
    const part = (await carrierOf(invoiceId)).order_number.slice(0, 13);
    const bank = candidateSearch(part, tenantId).filter!;

    const numberIds = await findInvoiceIdsByCompactNumber(
      prisma,
      tenantId,
      part,
    );

    expect(numberIds).not.toContain(invoiceId);
    for (const search of [
      buildInvoiceListWhere(tenantId, { search: part }),
      { tenant_id: tenantId, ...bank },
    ]) {
      expect(await prisma.invoice.count({ where: search })).toBe(0);
    }
  });

  it('WHEN a free draft is discarded THEN its hidden order is gone too', async () => {
    const invoiceId = (await create().expect(201)).body.id as string;
    const carrier = await carrierOf(invoiceId);

    await auth(api().delete(`/api/invoices/${invoiceId}`)).expect(200);

    expect(await prisma.salesOrder.count({ where: { id: carrier.id } })).toBe(
      0,
    );
  });

  it('refuses a read role with 403', async () => {
    const accounting = await createMemberBearer(
      prisma,
      app.get(AuthService),
      {
        tenantId,
        firebaseUid: 'unused',
        email: 'unused@example.com',
        role: 'ACCOUNTING',
      },
      'ACCOUNTING',
    );

    await create(accounting).expect(403);
  });

  it('does not create a draft for a customer of another tenant', async () => {
    const other = await createTestTenant(basePrisma);
    const otherOwner = await createMemberBearer(
      prisma,
      app.get(AuthService),
      other,
      'ADMIN',
    );

    await create(otherOwner).expect((res) =>
      expect([400, 422]).toContain(res.status),
    );
  });
});
