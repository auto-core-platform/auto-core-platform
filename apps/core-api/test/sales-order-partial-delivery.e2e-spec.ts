import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { LedgerService } from '../src/inventory/ledger.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  activateTestSite,
  runInTestSession,
  teardownTestSuite,
} from './helpers/role-session.js';
import {
  createPickBin,
  createStockedPart,
} from './helpers/sales-pick-fixtures.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';

describe('Partial delivery of a sales order (AUT-3373, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let otherTenant: TestTenantResult;
  let token: string;
  let otherToken: string;
  let customerId: string;
  let vendorId: string;
  let siteId: string;
  let binId: string;
  let missingPartId: string;

  const tenantPrisma = () => createTenantAwarePrisma(prisma, tenant.tenantId);
  const http = (
    method: 'get' | 'post' | 'put' | 'patch',
    path: string,
    bearer = token,
  ) =>
    request(app.getHttpServer())
      [method](`/api${path}`)
      .set('Authorization', `Bearer ${bearer}`);

  /** A fresh article with 5 units in stock. */
  const stockedPart = () =>
    createStockedPart({
      tenantPrisma: tenantPrisma(),
      tenantId: tenant.tenantId,
      ledger: app.get(LedgerService),
      inSession: (fn) => runInTestSession(tenant, siteId, fn),
      binId,
      skuPrefix: 'AUT3373',
    });

  const line = (
    catalogItemId: string,
    quantity: number,
    extra: Record<string, unknown> = {},
  ) => ({
    catalog_item_id: catalogItemId,
    description: 'Part',
    quantity,
    unit_price: 10.05,
    tax_rate: 20,
    ...extra,
  });

  const createOrder = async (items: object[], extra: object = {}) =>
    (
      await http('post', '/sales-orders')
        .send({ customer_id: customerId, items, ...extra })
        .expect(201)
    ).body as { id: string; items: { id: string }[]; total_amount: string };

  const partialInvoice = (orderId: string, bearer = token) =>
    http(
      'post',
      `/sales-orders/${orderId}/create-partial-invoice`,
      bearer,
    ).send({});

  const orderRow = (orderId: string) =>
    tenantPrisma().salesOrder.findFirstOrThrow({
      where: { id: orderId },
      include: { items: { orderBy: { position: 'asc' } } },
    });

  const followUps = (orderId: string) =>
    tenantPrisma().salesOrder.findMany({
      where: { follow_up_of_id: orderId },
      include: { items: { orderBy: { position: 'asc' } } },
    });

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    tenant = await createTestTenant(prisma, 'aut3373');
    otherTenant = await createTestTenant(prisma, 'aut3373-other');
    token = createTestAuthToken(app.get(AuthService), tenant);
    otherToken = createTestAuthToken(app.get(AuthService), otherTenant);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    await activateTestSite(prisma, tenant, siteId);
    const db = tenantPrisma();
    await seedReadySellerAndAccountingProfile(db, tenant.tenantId);
    customerId = (await seedInvoiceReadyCustomer(db, tenant.tenantId)).id;
    binId = await createPickBin(db, tenant.tenantId, siteId, 'W-01');
    missingPartId = (
      await db.catalogItem.create({
        data: {
          tenant_id: tenant.tenantId,
          sku: 'BP-3373-MAN',
          name: 'Brake pads',
          cost_price: 8,
          retail_price: 20,
        },
      })
    ).id;
    vendorId = (
      await db.vendor.create({
        data: {
          tenant_id: tenant.tenantId,
          name: 'Pad Vendor',
          email: 'pads@vendor.test',
          account_number: 'PAD001',
        },
      })
    ).id;
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, otherTenant.tenantId);
    await teardownTestSuite(app, prisma, tenant);
  });

  it('WHEN one of two parts is missing THEN only the stocked quantities are invoiced, issued, and the rest is a linked order', async () => {
    const filterId = await stockedPart();
    const order = await createOrder([
      line(filterId, 2),
      line(missingPartId, 1, {
        line_discount_type: 'PERCENTAGE',
        line_discount_value: 10,
      }),
      // 7 ordered, 5 in stock: one line is split.
      line(await stockedPart(), 7, {
        line_discount_type: 'PERCENTAGE',
        line_discount_value: 10,
      }),
    ]);

    const draft = await partialInvoice(order.id).expect(201);

    const original = await orderRow(order.id);
    const [followUp, ...rest] = await followUps(order.id);
    expect(rest).toEqual([]);
    expect(followUp.status).toBe('CONFIRMED');
    expect(followUp.customer_id).toBe(customerId);
    const shape = (items: typeof original.items) =>
      items.map((item) => [
        item.catalog_item_id === missingPartId ? 'pads' : 'stocked',
        Number(item.quantity),
        Number(item.unit_price),
        item.line_discount_type,
        Number(item.line_discount_value ?? 0),
      ]);
    expect(shape(original.items)).toEqual([
      ['stocked', 2, 10.05, null, 0],
      ['stocked', 5, 10.05, 'PERCENTAGE', 10],
    ]);
    expect(shape(followUp.items)).toEqual([
      ['pads', 1, 10.05, 'PERCENTAGE', 10],
      ['stocked', 2, 10.05, 'PERCENTAGE', 10],
    ]);
    expect(
      Number(original.total_amount) + Number(followUp.total_amount),
    ).toBeCloseTo(Number(order.total_amount), 2);

    const detail = await http('get', `/sales-orders/${order.id}`).expect(200);
    expect(detail.body.follow_ups).toEqual([
      { id: followUp.id, order_number: followUp.order_number },
    ]);
    const followUpDetail = await http(
      'get',
      `/sales-orders/${followUp.id}`,
    ).expect(200);
    expect(followUpDetail.body.follow_up_of).toEqual({
      id: order.id,
      order_number: original.order_number,
    });

    await http('put', `/sales/invoices/${draft.body.id}/finalize`).expect(200);
    expect((await orderRow(order.id)).status).toBe('INVOICED');
  });

  it('WHEN another customer pays the order THEN the follow-up order keeps that invoice recipient', async () => {
    const payer = await seedInvoiceReadyCustomer(
      tenantPrisma(),
      tenant.tenantId,
    );
    const order = await createOrder(
      [line(await stockedPart(), 1), line(missingPartId, 1)],
      { billToCustomerId: payer.id },
    );

    const draft = await partialInvoice(order.id).expect(201);

    const [followUp] = await followUps(order.id);
    expect(followUp.bill_to_customer_id).toBe(payer.id);
    expect(draft.body.customer_id).toBe(payer.id);
  });

  it('WHEN the button is clicked twice at once THEN one invoice and one follow-up order exist', async () => {
    const order = await createOrder([
      line(await stockedPart(), 1),
      line(missingPartId, 1),
    ]);

    const responses = await Promise.all([
      partialInvoice(order.id),
      partialInvoice(order.id),
    ]);

    expect(responses.map((res) => res.status).sort()).toEqual([201, 400]);
    expect(responses.find((res) => res.status === 400)?.body.code).toBe(
      'SALES_ORDER_HAS_INVOICE',
    );
    expect(await followUps(order.id)).toHaveLength(1);
    expect(
      await tenantPrisma().invoice.count({
        where: { sales_order_id: order.id },
      }),
    ).toBe(1);
  });

  it('WHEN a confirmed order holds its stock THEN that stock is delivered and stays held for it (AUT-3363)', async () => {
    const partId = await stockedPart();
    const order = await createOrder([line(partId, 7)]);
    await http('patch', `/sales-orders/${order.id}`)
      .send({ status: 'CONFIRMED' })
      .expect(200);

    await partialInvoice(order.id).expect(201);

    const [followUp] = await followUps(order.id);
    const [kept] = (await orderRow(order.id)).items;
    expect([kept, followUp.items[0]].map((i) => Number(i.quantity))).toEqual([
      5, 2,
    ]);
    const held = await tenantPrisma().salesOrderItemReservation.findMany({
      where: { catalog_item_id: partId },
    });
    expect(
      held.map((row) => [row.sales_order_item_id, Number(row.quantity)]),
    ).toEqual([[kept.id, 5]]);
  });

  it('WHEN nothing is in stock THEN the request is refused and the order is unchanged', async () => {
    const order = await createOrder([line(missingPartId, 2)]);

    const refused = await partialInvoice(order.id).expect(422);

    expect(refused.body.code).toBe('SALES_ORDER_NOTHING_IN_STOCK');
    expect(await followUps(order.id)).toEqual([]);
    const row = await orderRow(order.id);
    expect(row.status).toBe('DRAFT');
    expect(row.items.map((item) => Number(item.quantity))).toEqual([2]);
  });

  it('WHEN everything is in stock THEN the invoice takes the whole order and no follow-up is made', async () => {
    const order = await createOrder([line(await stockedPart(), 2)]);

    await partialInvoice(order.id).expect(201);

    expect(await followUps(order.id)).toEqual([]);
  });

  it("WHEN another tenant asks for this tenant's order THEN it is not found and nothing changes", async () => {
    const order = await createOrder([
      line(await stockedPart(), 1),
      line(missingPartId, 1),
    ]);

    await partialInvoice(order.id, otherToken).expect(404);

    expect(await followUps(order.id)).toEqual([]);
    expect((await orderRow(order.id)).items).toHaveLength(2);
  });

  it('WHEN the missing part is on a supplier order THEN that line waits for the follow-up order', async () => {
    const order = await createOrder([
      line(await stockedPart(), 1),
      line(missingPartId, 1),
    ]);
    const padLineId = order.items[1].id;
    await http('patch', `/sales-orders/${order.id}`)
      .send({ status: 'CONFIRMED' })
      .expect(200);
    const ordered = await http('post', '/counter-parts/supplier-orders')
      .send({
        vendorId,
        lines: [{ salesOrderItemId: padLineId, unitCost: 8 }],
      })
      .expect(201);

    await partialInvoice(order.id).expect(201);

    const [followUp] = await followUps(order.id);
    const supplierLine =
      await tenantPrisma().purchaseOrderItem.findFirstOrThrow({
        where: { purchase_order_id: ordered.body.purchaseOrderId },
      });
    expect(supplierLine.sales_order_id).toBe(followUp.id);
    expect(supplierLine.sales_order_item_id).toBe(followUp.items[0].id);
  });

  it('WHEN the down payment exceeds what is in stock THEN the split is refused', async () => {
    const order = await createOrder([
      line(await stockedPart(), 1),
      line(missingPartId, 1, { unit_price: 500 }),
    ]);
    await http('post', '/down-payments')
      .send({ salesOrderId: order.id, amount: 300 })
      .expect(201);

    const refused = await partialInvoice(order.id).expect(409);

    expect(refused.body.code).toBe('SALES_ORDER_PARTIAL_DOWN_PAYMENT');
    expect(await followUps(order.id)).toEqual([]);
  });
});
