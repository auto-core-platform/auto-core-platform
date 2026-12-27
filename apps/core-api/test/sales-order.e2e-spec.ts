import { createE2eApp } from './helpers/e2e-suite.js';
import { AuthService } from '../src/auth/auth.service.js';

import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createMemberBearer, createTenantAwarePrisma, createTestAuthToken, createTestTenant, resolveTestMainSiteId, type TestTenantResult } from './tenant-test-utils.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import { calendarYearInTimeZone } from '../src/sales/helpers/invoice-number.helpers.js';

describe('Sales Order Workflow (e2e)', () => {
  let app: INestApplication;
  let authToken: string;
  let prisma: PrismaService;
  let basePrisma: PrismaService;
  let tenant: TestTenantResult;
  let customerId: string;
  let catalogItemId: string;
  let locationId: string;

  beforeAll(async () => {
    app = await createE2eApp();

    prisma = app.get<PrismaService>(PrismaService);

    basePrisma = prisma;
    const testTenant = await createTestTenant(prisma);
    tenant = testTenant;
    prisma = createTenantAwarePrisma(prisma, testTenant.tenantId);
    authToken = createTestAuthToken(app.get(AuthService), testTenant);

    // Clean up
    try {
      await prisma.$executeRawUnsafe(`
        TRUNCATE TABLE 
          "inventory_transactions",
          "inventory_stocks",
          "storage_locations",
          "invoice_items",
          "invoices",
          "invoice_sequences",
          "sales_order_items",
          "sales_orders",
          "customers",
          "catalog_items",
          "revenue_groups",
          "brands"
        CASCADE;
      `);
    } catch (error) {
      console.error('Cleanup failed:', error);
      throw error;
    }

    await seedReadySellerAndAccountingProfile(prisma, testTenant.tenantId);
    const customer = await seedInvoiceReadyCustomer(prisma, testTenant.tenantId);
    customerId = customer.id;

    // Create Catalog Item
    const item = await prisma.catalogItem.create({
      data: {
        tenant_id: testTenant.tenantId,
        sku: 'PART-001',
        name: 'Oil Filter',
        cost_price: 5.0,
        retail_price: 10.0,
        unit: 'pcs',
      },
    });
    catalogItemId = item.id;

    const siteId = await resolveTestMainSiteId(prisma, testTenant.tenantId);
    const location = await prisma.storageLocation.create({
      data: {
        tenant_id: testTenant.tenantId,
        code: `LOC-SO-${Date.now()}`,
        name: `SO-Location-${Date.now()}`,
        type: 'warehouse',
        site_id: siteId,
      },
    });
    locationId = location.id;

    await prisma.inventoryStock.create({
      data: {
        tenant_id: testTenant.tenantId,
        catalog_item_id: catalogItemId,
        site_id: siteId,
        location_id: locationId,
        quantity_on_hand: 100,
      },
    });
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  it('keeps tax_rate 0, defaults a missing rate and rejects rates outside the allowed list', async () => {
    const body = (tax_rate?: number) => ({
      customer_id: customerId,
      items: [
        {
          catalog_item_id: catalogItemId,
          description: 'Export part',
          quantity: 1,
          unit_price: 10.0,
          ...(tax_rate === undefined ? {} : { tax_rate }),
        },
      ],
    });

    const zeroRes = await request(app.getHttpServer())
      .post('/api/sales-orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send(body(0))
      .expect(201);
    const zeroItem = await prisma.salesOrderItem.findFirstOrThrow({
      where: { sales_order_id: zeroRes.body.id },
    });
    expect(Number(zeroItem.tax_rate)).toBe(0);

    const defaultRes = await request(app.getHttpServer())
      .post('/api/sales-orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send(body())
      .expect(201);
    const defaultItem = await prisma.salesOrderItem.findFirstOrThrow({
      where: { sales_order_id: defaultRes.body.id },
    });
    expect(Number(defaultItem.tax_rate)).toBe(20);

    const rejected = await request(app.getHttpServer())
      .post('/api/sales-orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send(body(33))
      .expect(400);
    expect(rejected.body.code).toBe('SALES_ORDER_TAX_RATE_NOT_ALLOWED');

    await request(app.getHttpServer())
      .patch(`/api/sales-orders/${zeroRes.body.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send(body(33))
      .expect(400);
  });

  it('carries a 0 % line into the invoice draft with zero tax', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/api/sales-orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customer_id: customerId,
        items: [
          {
            catalog_item_id: catalogItemId,
            description: 'Export part',
            quantity: 2,
            unit_price: 10.0,
            tax_rate: 0,
          },
        ],
      })
      .expect(201);

    const invoiceRes = await request(app.getHttpServer())
      .post(`/api/sales-orders/${createRes.body.id}/create-invoice`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);

    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { id: invoiceRes.body.id },
      include: { items: true },
    });
    expect(invoice.items).toHaveLength(1);
    expect(Number(invoice.items[0].tax_rate)).toBe(0);
    expect(Number(invoice.total_tax)).toBe(0);
    expect(Number(invoice.total_gross)).toBe(20);
  });

  it('AUT-4369: bills labor without a vehicle to the labor revenue group', async () => {
    const labor = await prisma.revenueGroup.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'Arbeit AUT-4369',
        tax_rate: 20,
        account_number: '4000',
      },
    });
    await prisma.financeSettings.updateMany({
      where: { tenant_id: tenant.tenantId },
      data: { default_revenue_group_labor_id: labor.id },
    });
    const createRes = await request(app.getHttpServer())
      .post('/api/sales-orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customer_id: customerId,
        items: [
          {
            description: 'Straighten loose wheel',
            is_labor: true,
            quantity: 1.5,
            unit_price: 90,
            tax_rate: 20,
          },
        ],
      })
      .expect(201);
    expect(createRes.body.vehicle_id).toBeNull();
    expect(createRes.body.items[0].is_labor).toBe(true);

    const invoiceRes = await request(app.getHttpServer())
      .post(`/api/sales-orders/${createRes.body.id}/create-invoice`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);
    const [line] = await prisma.invoiceItem.findMany({
      where: { invoice_id: invoiceRes.body.id },
    });
    expect(line.revenue_group_id).toBe(labor.id);
    expect(Number(line.line_total)).toBe(135);
  });

  it('should create a sales order, update it, and convert to invoice', async () => {
    // 1. Create Sales Order
    const createRes = await request(app.getHttpServer())
      .post('/api/sales-orders')
        .set('Authorization', `Bearer ${authToken}`)
      .send({
        customer_id: customerId,
        items: [
          {
            catalog_item_id: catalogItemId,
            description: 'Oil Filter',
            quantity: 2,
            unit_price: 10.0,
            tax_rate: 20,
          },
        ],
        notes: 'Test Order',
      })
      .expect(201);

    const orderId = createRes.body.id;
    expect(createRes.body.order_number).toMatch(
      new RegExp(`^SO-${calendarYearInTimeZone(new Date())}-\\d+$`),
    );
    expect(createRes.body.status).toBe('DRAFT');
    expect(createRes.body.total_amount).toBe('20'); // 2 * 10

    // 2. Update Sales Order (Change Quantity)
    await request(app.getHttpServer())
      .patch(`/api/sales-orders/${orderId}`)
        .set('Authorization', `Bearer ${authToken}`)
      .send({
        items: [
          {
            catalog_item_id: catalogItemId,
            description: 'Oil Filter',
            quantity: 3,
            unit_price: 10.0,
            tax_rate: 20,
          },
        ],
      })
      .expect(200);

    // Verify update
    const updatedOrder = await prisma.salesOrder.findFirstOrThrow({
      where: { id: orderId },
    });
    expect(Number(updatedOrder.total_amount)).toBe(30);

    // 3. Convert to Invoice
    const invoiceRes = await request(app.getHttpServer())
      .post(`/api/sales-orders/${orderId}/create-invoice`)
        .set('Authorization', `Bearer ${authToken}`)
      .expect(201);

    expect(invoiceRes.body.sales_order_id).toBe(orderId);
    expect(invoiceRes.body.invoice_number).toBeNull();
    expect(invoiceRes.body.status).toBe('DRAFT');

    const pendingOrder = await prisma.salesOrder.findFirstOrThrow({
      where: { id: orderId },
    });
    expect(pendingOrder.status).toBe('CONFIRMED');

    // 4. Finalize invoice to lock order (create-invoice auto-confirms DRAFT sales orders)
    const finalizeRes = await request(app.getHttpServer())
      .put(`/api/sales/invoices/${invoiceRes.body.id}/finalize`)
        .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(finalizeRes.body.status).toBe('FINALIZED');
    expect(finalizeRes.body.invoice_number).toMatch(/RE-\d{4}-\d{4}/);

    const finalOrder = await prisma.salesOrder.findFirstOrThrow({
      where: { id: orderId },
    });
    expect(finalOrder.status).toBe('INVOICED');
  });

  describe('diff-based item update (AUT-1202)', () => {
    const line = (description: string, quantity: number) => ({
      catalog_item_id: catalogItemId,
      description,
      quantity,
      unit_price: 10,
      tax_rate: 20,
    });

    const createOrder = async (lines: ReturnType<typeof line>[]) => {
      const res = await request(app.getHttpServer())
        .post('/api/sales-orders')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ customer_id: customerId, items: lines })
        .expect(201);
      return res.body as {
        id: string;
        items: Array<{ id: string; description: string }>;
      };
    };

    const patchItems = (orderId: string, items: unknown[]) =>
      request(app.getHttpServer())
        .patch(`/api/sales-orders/${orderId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ items });

    it('keeps the ids of untouched lines when one quantity changes', async () => {
      const order = await createOrder([line('A', 1), line('B', 2), line('C', 3)]);
      const [a, b, c] = order.items;

      const res = await patchItems(order.id, [
        { id: a.id, ...line('A', 1) },
        { id: b.id, ...line('B', 5) },
        { id: c.id, ...line('C', 3) },
      ]).expect(200);

      expect(res.body.items.map((i: { id: string }) => i.id)).toEqual([
        a.id,
        b.id,
        c.id,
      ]);
      expect(res.body.items[1].quantity).toBe('5');
      expect(res.body.total_amount).toBe('90');
    });

    it('deletes only removed lines and inserts only new ones', async () => {
      const order = await createOrder([line('A', 1), line('B', 2)]);
      const [a, b] = order.items;

      const res = await patchItems(order.id, [
        { id: a.id, ...line('A', 1) },
        line('New', 4),
      ]).expect(200);

      const ids = res.body.items.map((i: { id: string }) => i.id);
      expect(ids[0]).toBe(a.id);
      expect(ids).not.toContain(b.id);
      expect(res.body.items[1].description).toBe('New');
      expect(
        await prisma.salesOrderItem.count({ where: { sales_order_id: order.id } }),
      ).toBe(2);
    });

    it('403 for a TECH member patching items by id and leaves the lines unchanged', async () => {
      const order = await createOrder([line('A', 1)]);
      const techBearer = await createMemberBearer(
        basePrisma,
        app.get(AuthService),
        tenant,
        'TECH',
      );

      await request(app.getHttpServer())
        .patch(`/api/sales-orders/${order.id}`)
        .set('Authorization', techBearer)
        .send({ items: [{ id: order.items[0].id, ...line('A', 9) }] })
        .expect(403);

      const stored = await prisma.salesOrderItem.findMany({
        where: { sales_order_id: order.id },
      });
      expect(stored.map((i) => i.id)).toEqual([order.items[0].id]);
      expect(Number(stored[0].quantity)).toBe(1);
    });

    it('rejects an item id of another order with 422 and changes nothing', async () => {
      const order = await createOrder([line('A', 1)]);
      const other = await createOrder([line('Other', 1)]);

      await patchItems(order.id, [
        { id: other.items[0].id, ...line('Stolen', 9) },
      ]).expect(422);

      const mine = await prisma.salesOrderItem.findMany({
        where: { sales_order_id: order.id },
      });
      expect(mine.map((i) => i.id)).toEqual([order.items[0].id]);
      const theirs = await prisma.salesOrderItem.findFirstOrThrow({
        where: { id: other.items[0].id },
      });
      expect(theirs.sales_order_id).toBe(other.id);
      expect(theirs.description).toBe('Other');
    });
  });

  describe('order total under concurrent updates (AUT-3356)', () => {
    const line = (unitPrice: number) => ({
      catalog_item_id: catalogItemId,
      description: 'Concurrent part',
      quantity: 1,
      unit_price: unitPrice,
      tax_rate: 20,
    });

    const createOrder = async () => {
      const res = await request(app.getHttpServer())
        .post('/api/sales-orders')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ customer_id: customerId, items: [line(100)] })
        .expect(201);
      return res.body.id as string;
    };

    const patchOrder = (orderId: string, body: object, bearer = authToken) =>
      request(app.getHttpServer())
        .patch(`/api/sales-orders/${orderId}`)
        .set('Authorization', `Bearer ${bearer}`)
        .send(body);

    const storedTotals = async (orderId: string) => {
      const order = await prisma.salesOrder.findFirstOrThrow({
        where: { id: orderId },
        include: { items: true },
      });
      return {
        order,
        total: Number(order.total_amount),
        lineSum: order.items.reduce((sum, item) => sum + Number(item.total), 0),
      };
    };

    it('keeps total_amount equal to the line sum after 20 concurrent line, note, status and vehicle changes', async () => {
      const vehicle = await prisma.vehicle.create({
        data: {
          tenant_id: tenant.tenantId,
          customer_id: customerId,
          make: 'VW',
          model: 'Golf',
          year: 2020,
        },
      });
      const orderId = await createOrder();
      const changes = Array.from({ length: 5 }, (_, i) => [
        { items: [line(500 + i)] },
        { notes: `Note ${i}` },
        { status: 'CONFIRMED' },
        { vehicle_id: vehicle.id },
      ]).flat();

      const results = await Promise.all(
        changes.map((change) => patchOrder(orderId, change)),
      );

      results.forEach((res, index) => {
        // A second confirm may lose the status race with 409; every other change succeeds.
        const allowed = 'status' in changes[index] ? [200, 409] : [200];
        expect(allowed).toContain(res.status);
      });
      const { order, total, lineSum } = await storedTotals(orderId);
      expect(lineSum).toBeGreaterThanOrEqual(500);
      expect(total).toBe(lineSum);
      expect(order.status).toBe('CONFIRMED');
      expect(order.vehicle_id).toBe(vehicle.id);
    });

    it('AUT-3376: a customer change clears the vehicle and keeps the lines; a customer of another tenant is refused', async () => {
      const vehicle = await prisma.vehicle.create({
        data: {
          tenant_id: tenant.tenantId,
          customer_id: customerId,
          make: 'VW',
          model: 'Polo',
          year: 2021,
        },
      });
      const next = await seedInvoiceReadyCustomer(prisma, tenant.tenantId);
      const other = await createTestTenant(basePrisma);
      const foreign = await seedInvoiceReadyCustomer(basePrisma, other.tenantId);
      const orderId = await createOrder();

      await patchOrder(orderId, { vehicle_id: vehicle.id }).expect(200);
      await patchOrder(orderId, { customer_id: foreign.id }).expect(400);
      expect((await storedTotals(orderId)).order).toMatchObject({
        customer_id: customerId,
        vehicle_id: vehicle.id,
      });

      await patchOrder(orderId, { customer_id: next.id }).expect(200);
      const { order } = await storedTotals(orderId);
      expect(order).toMatchObject({ customer_id: next.id, vehicle_id: null });
      expect(order.items).toHaveLength(1);
    });

    it('writes no total on a note or status change', async () => {
      const orderId = await createOrder();
      // A marker that no line sum produces: any write of the total would replace it.
      await prisma.salesOrder.updateMany({
        where: { id: orderId },
        data: { total_amount: 999 },
      });

      await patchOrder(orderId, { notes: 'Only a note' }).expect(200);
      await patchOrder(orderId, { status: 'CONFIRMED' }).expect(200);

      expect((await storedTotals(orderId)).total).toBe(999);
    });

    it('404 for another tenant and leaves the order unchanged', async () => {
      const orderId = await createOrder();
      const before = await storedTotals(orderId);
      const otherTenant = await createTestTenant(basePrisma);

      await patchOrder(
        orderId,
        { items: [line(1)] },
        createTestAuthToken(app.get(AuthService), otherTenant),
      ).expect(404);

      const after = await storedTotals(orderId);
      expect(after.total).toBe(100);
      expect(after.order.updatedAt).toEqual(before.order.updatedAt);
    });
  });

  it('should prevent deleting non-draft orders', async () => {
    // Create order
    const createRes = await request(app.getHttpServer())
      .post('/api/sales-orders')
        .set('Authorization', `Bearer ${authToken}`)
      .send({
        customer_id: customerId,
        items: [
          {
            catalog_item_id: catalogItemId,
            description: 'Part',
            quantity: 1,
            unit_price: 10,
            tax_rate: 20,
          },
        ],
      })
      .expect(201);

    const orderId = createRes.body.id;

    // Move to INVOICED directly (via DB to simulate state) or using API
    await prisma.salesOrder.updateMany({
      where: { id: orderId },
      data: { status: 'CONFIRMED' },
    });

    // Attempt Delete
    await request(app.getHttpServer())
      .delete(`/api/sales-orders/${orderId}`)
        .set('Authorization', `Bearer ${authToken}`)
      .expect(400); // Bad Request
  });

  it('should maintain sequential numbering', async () => {
    // Create two orders rapidly
    const req = request(app.getHttpServer());

    const [res1, res2] = await Promise.all([
      req
        .post('/api/sales-orders')
          .set('Authorization', `Bearer ${authToken}`)
        .send({ customer_id: customerId, items: [] }),
      req
        .post('/api/sales-orders')
          .set('Authorization', `Bearer ${authToken}`)
        .send({ customer_id: customerId, items: [] }),
    ]);

    expect(res1.status).toBe(201);
    expect(res2.status).toBe(201);
    expect(res1.body.order_number).toBeDefined();
    expect(res2.body.order_number).toBeDefined();

    const num1 = parseInt(res1.body.order_number.split('-').pop());
    const num2 = parseInt(res2.body.order_number.split('-').pop());

    expect(Math.abs(num1 - num2)).toBe(1);
  });

  describe('two people in the same order (AUT-3355)', () => {
    let colleague: string;

    beforeAll(async () => {
      colleague = await createMemberBearer(basePrisma, app.get(AuthService), tenant, 'SALES');
      const user = await basePrisma.user.update({
        where: { email: `sales-${tenant.tenantId}@example.com` },
        data: { firstName: 'Berta', lastName: 'Teiledienst' },
      });
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: await resolveTestMainSiteId(prisma, tenant.tenantId),
          user_id: user.id,
        },
      });
    });

    it('tells the Sales role that a line is below cost, but never the cost (AUT-3378)', async () => {
      // Creating needs an active site, which the edits of the tests above do not.
      await basePrisma.user.update({
        where: { email: `sales-${tenant.tenantId}@example.com` },
        data: {
          active_site_id: await resolveTestMainSiteId(prisma, tenant.tenantId),
        },
      });
      const line = {
        catalog_item_id: catalogItemId,
        description: 'Oil Filter',
        quantity: 1,
        unit_price: 10.0,
      };
      const created = await request(app.getHttpServer())
        .post('/api/sales-orders')
        .set('Authorization', colleague)
        .send({ customer_id: customerId, items: [line] })
        .expect(201);
      expect(created.body.items[0].below_cost).toBe(false);

      // Only the discount takes the line under the cost of 5.
      const updated = await request(app.getHttpServer())
        .patch(`/api/sales-orders/${created.body.id}`)
        .set('Authorization', colleague)
        .send({
          items: [
            {
              ...line,
              id: created.body.items[0].id,
              line_discount_type: 'PERCENTAGE',
              line_discount_value: 60,
            },
          ],
        })
        .expect(200);
      const read = await request(app.getHttpServer())
        .get(`/api/sales-orders/${created.body.id}`)
        .set('Authorization', colleague)
        .expect(200);
      const list = await request(app.getHttpServer())
        .get('/api/sales-orders')
        .set('Authorization', colleague)
        .expect(200);
      const listed = list.body.data.find(
        (order: { id: string }) => order.id === created.body.id,
      );

      for (const order of [updated.body, read.body, listed]) {
        expect(order.items[0].below_cost).toBe(true);
      }
      for (const body of [created.body, updated.body, read.body, list.body]) {
        expect(JSON.stringify(body)).not.toContain('cost_price');
      }
    });

    const line = (description: string, unit_price: number, id?: string) => ({
      ...(id ? { id } : {}),
      description,
      quantity: 1,
      unit_price,
    });

    const createOrder = async () => {
      const res = await request(app.getHttpServer())
        .post('/api/sales-orders')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ customer_id: customerId, items: [line('Bremsscheibe', 100)] })
        .expect(201);
      return getOrder(res.body.id as string);
    };

    const getOrder = async (id: string) =>
      (
        await request(app.getHttpServer())
          .get(`/api/sales-orders/${id}`)
          .set('Authorization', `Bearer ${authToken}`)
          .expect(200)
      ).body as {
        id: string;
        updatedAt: string;
        total_amount: string;
        items: Array<{ id: string; description: string; unit_price: string }>;
      };

    const patch = (id: string, bearer: string, body: object) =>
      request(app.getHttpServer())
        .patch(`/api/sales-orders/${id}`)
        .set('Authorization', bearer)
        .send(body);

    it('rejects a stale save with SALES_ORDER_STALE and keeps the other line and price', async () => {
      const loaded = await createOrder();
      const [first] = loaded.items;

      await patch(loaded.id, colleague, {
        expectedUpdatedAt: loaded.updatedAt,
        items: [line('Bremsscheibe', 111, first.id), line('BMW Filter', 12)],
      }).expect(200);

      const stale = await patch(loaded.id, `Bearer ${authToken}`, {
        expectedUpdatedAt: loaded.updatedAt,
        items: [line('Bremsscheibe', 90, first.id)],
      }).expect(409);
      expect(stale.body.code).toBe('SALES_ORDER_STALE');
      expect(JSON.stringify(stale.body)).toContain('Berta Teiledienst');

      const stored = await getOrder(loaded.id);
      expect(stored.items.map((i) => [i.description, Number(i.unit_price)])).toEqual([
        ['Bremsscheibe', 111],
        ['BMW Filter', 12],
      ]);
      expect(Number(stored.total_amount)).toBe(123);

      await patch(loaded.id, `Bearer ${authToken}`, {
        expectedUpdatedAt: stored.updatedAt,
        items: [line('Bremsscheibe', 90, first.id), line('BMW Filter', 12, stored.items[1].id)],
      }).expect(200);
    });

    it('lets exactly one of two parallel saves of the same version through', async () => {
      const loaded = await createOrder();
      const [first] = loaded.items;
      const save = (bearer: string, price: number) =>
        patch(loaded.id, bearer, {
          expectedUpdatedAt: loaded.updatedAt,
          items: [line('Bremsscheibe', price, first.id)],
        });

      const results = await Promise.all([
        save(`Bearer ${authToken}`, 90),
        save(colleague, 110),
      ]);

      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    });

    it('does not reveal or change an order of another tenant', async () => {
      const loaded = await createOrder();
      const other = await createTestTenant(basePrisma);
      const foreign = createTestAuthToken(app.get(AuthService), other);

      await patch(loaded.id, `Bearer ${foreign}`, {
        expectedUpdatedAt: new Date(0).toISOString(),
        items: [],
      }).expect(404);
      expect((await getOrder(loaded.id)).items).toHaveLength(1);
    });
  });
});
