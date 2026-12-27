import { INestApplication } from '@nestjs/common';
import { LocationType } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  seedTestEmployee,
} from './tenant-test-utils.js';

/**
 * AUT-3137: parts purchase prices and stock values reach only owner, admin, the Teiledienst function and, read
 * only, accounting.
 */
describe('Parts purchase price visibility (AUT-3137 e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let owner: string;
  let sales: string;
  let accounting: string;
  let itemId: string;
  let binId: string;
  let countId: string;
  let orderId: string;
  let customerId: string;
  let vendorId: string;

  const COST_KEYS =
    /"(cost_price|vendor_costs|cost_basis|extended_value|unitCost|unitCostSource)"/;

  const get = (url: string, as: string) =>
    request(app.getHttpServer()).get(url).set('Authorization', as);
  const post = (url: string, body: object, as = owner) =>
    request(app.getHttpServer()).post(url).set('Authorization', as).send(body);

  /** The four reads of the ticket that carry a price for someone who may see it. */
  const stockReads = () => [
    '/api/inventory',
    `/api/inventory/${itemId}`,
    `/api/inventory/${itemId}/history`,
    `/api/sales-orders/${orderId}`,
  ];

  async function kpiUrl() {
    const year = new Date().getUTCFullYear();
    const siteId = await resolveTestMainSiteId(prisma, tenantId);
    return `/api/reports/workshop-kpis?from=${year}-01-01&to=${year}-12-31&groupBy=week&siteId=${siteId}`;
  }

  async function member(role: 'SALES' | 'ACCOUNTING', siteId: string) {
    const tenant = await prisma.tenant.findUniqueOrThrow({
      where: { id: tenantId },
    });
    const bearer = await createMemberBearer(
      prisma,
      app.get(AuthService),
      { tenantId, tenantName: tenant.name } as never,
      role,
    );
    const user = await prisma.user.update({
      where: { firebaseUid: `e2e-${role.toLowerCase()}-${tenantId}` },
      data: { active_site_id: siteId },
      select: { id: true },
    });
    await createTenantAwarePrisma(prisma, tenantId).siteMembership.create({
      data: { tenant_id: tenantId, user_id: user.id, site_id: siteId },
    });
    return bearer;
  }

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    prisma = app.get(PrismaService);
    const testTenant = await createTestTenant(prisma, 'aut3137');
    tenantId = testTenant.tenantId;
    owner = `Bearer ${createTestAuthToken(app.get(AuthService), testTenant)}`;
    const siteId = await resolveTestMainSiteId(prisma, tenantId);
    const db = createTenantAwarePrisma(prisma, tenantId);
    const warehouse = await db.storageLocation.create({
      data: {
        tenant_id: tenantId,
        code: 'WH-3137',
        name: 'Warehouse',
        type: LocationType.warehouse,
        site_id: siteId,
      },
    });
    binId = (
      await db.storageLocation.create({
        data: {
          tenant_id: tenantId,
          code: 'A-01',
          name: 'A-01',
          type: LocationType.bin,
          parent_id: warehouse.id,
          site_id: siteId,
        },
      })
    ).id;
    const item = await post('/api/inventory', {
      sku: 'OF-3137',
      name: 'Oil filter',
      cost_price: 33.5,
      retail_price: 74.9,
    }).expect(201);
    itemId = item.body.id as string;
    await post(`/api/inventory/${itemId}/receive`, {
      locationId: binId,
      quantity: 10,
    }).expect(204);
    const count = await post('/api/inventory-counts', {
      scope: 'SITE',
      effectiveDate: new Date().toISOString().slice(0, 10),
    }).expect(201);
    countId = count.body.id as string;
    await post(`/api/inventory-counts/${countId}/open`, {}).expect(200);
    const opened = await get(`/api/inventory-counts/${countId}`, owner).expect(
      200,
    );
    await post(
      `/api/inventory-counts/${countId}/lines/${opened.body.lines[0].id}/entries`,
      { quantity: 9 },
    ).expect(201);
    await post(`/api/inventory-counts/${countId}/complete`, {}).expect(200);
    const customer = await db.customer.create({
      data: {
        tenant_id: tenantId,
        type: 'PRIVATE',
        first_name: 'Paula',
        last_name: 'Part',
        // A workshop order needs a complete customer address.
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
      },
    });
    const order = await post('/api/sales-orders', {
      customer_id: customer.id,
      items: [
        {
          catalog_item_id: itemId,
          description: 'Oil filter',
          quantity: 1,
          unit_price: 74.9,
          tax_rate: 20,
        },
      ],
    }).expect(201);
    orderId = order.body.id as string;
    customerId = customer.id;
    const vendor = await db.vendor.create({
      data: { tenant_id: tenantId, name: 'Teile Nord' },
    });
    vendorId = vendor.id;
    await db.vendorArticle.create({
      data: {
        tenant_id: tenantId,
        vendor_id: vendorId,
        catalog_item_id: itemId,
        vendor_article_no: 'TN-3137',
        last_cost: 29.9,
      },
    });
    sales = await member('SALES', siteId);
    accounting = await member('ACCOUNTING', siteId);
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenantId);
    await teardownTestApp(app, prisma);
  });

  it('WHEN a sales member reads stock, a stocktake, a sales order and the KPIs THEN no purchase price is in the answer', async () => {
    for (const url of [...stockReads(), `/api/inventory-counts/${countId}`]) {
      const res = await get(url, sales).expect(200);
      expect([url, COST_KEYS.test(res.text)]).toEqual([url, false]);
    }
    const detail = await get(`/api/inventory/${itemId}`, sales).expect(200);
    expect(detail.body).toMatchObject({ price: 74.9, quantity_available: 10 });

    const kpis = await get(await kpiUrl(), sales).expect(200);
    expect(kpis.body).not.toHaveProperty('parts_turnover');

    const protocol = await get(
      `/api/inventory-counts/${countId}/protocol`,
      sales,
    ).expect(200);
    expect(protocol.body).toMatchObject({
      valuesVisible: false,
      totals: null,
    });
    expect(protocol.body.lines[0].unitValue).toBeNull();
  });

  it('WHEN the owner reads the same THEN the purchase prices are there', async () => {
    const detail = await get(`/api/inventory/${itemId}`, owner).expect(200);
    expect(detail.body.cost_price).toBe(33.5);
    const history = await get(`/api/inventory/${itemId}/history`, owner).expect(
      200,
    );
    expect(history.body.data[0]).toMatchObject({
      cost_basis: expect.any(String),
      extended_value: expect.any(String),
    });
    const order = await get(`/api/sales-orders/${orderId}`, owner).expect(200);
    expect(order.body.items[0].catalog_item.cost_price).toBeDefined();
    const kpis = await get(await kpiUrl(), owner).expect(200);
    expect(kpis.body.parts_turnover).toHaveProperty('average_stock_value');
  });

  it('WHEN accounting reads a stocktake THEN it sees the values and still may not count or change an item', async () => {
    const count = await get(
      `/api/inventory-counts/${countId}`,
      accounting,
    ).expect(200);
    expect(count.body.lines[0].unitCost).toEqual(expect.any(String));

    await post(
      `/api/inventory-counts/${countId}/finish`,
      {},
      accounting,
    ).expect(403);
    await request(app.getHttpServer())
      .patch(`/api/inventory/${itemId}`)
      .set('Authorization', accounting)
      .send({ cost_price: 1 })
      .expect(403);
  });

  it('WHEN a sales member sends an internal cost rate with order lines THEN the answer is 403', async () => {
    const missing = '00000000-0000-4000-8000-000000000000';
    await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${missing}/tasks/${missing}/line-items`)
      .set('Authorization', sales)
      .send({
        expectedLineItemsVersion: 0,
        items: [{ type: 'LABOR', internalCostRate: 40 }],
      })
      .expect(403);
  });

  it('WHEN a sales member without the Teiledienst function orders a part THEN the supplier price is on the order line', async () => {
    const created = await post(
      '/api/purchase-orders',
      { vendorId, items: [] },
      sales,
    ).expect(201);
    const purchaseOrderId = created.body.id as string;

    // The source of the quick entry on the order page.
    const costs = await get(
      `/api/purchase-order-part-costs?itemIds=${itemId}`,
      sales,
    ).expect(200);
    expect(costs.body).toEqual([
      {
        catalogItemId: itemId,
        cost_price: 33.5,
        vendor_costs: [{ vendor_id: vendorId, last_cost: 29.9 }],
      },
    ]);
    const unitCost = costs.body[0].vendor_costs[0].last_cost as number;
    await post(
      `/api/purchase-orders/${purchaseOrderId}/items`,
      { items: [{ catalogItemId: itemId, quantity: 2, unitCost }] },
      sales,
    ).expect(201);

    const ordered = await get(
      `/api/purchase-orders/${purchaseOrderId}`,
      sales,
    ).expect(200);
    expect(Number(ordered.body.items[0].unit_cost)).toBe(29.9);

    // The source of the supplier bill entry.
    const billing = await get(
      `/api/purchase-invoice-part-costs?itemIds=${itemId}`,
      sales,
    ).expect(200);
    expect(billing.body[0].cost_price).toBe(33.5);
  });

  it('WHEN a sales member reads the parts demand THEN it still carries the unit cost', async () => {
    const db = createTenantAwarePrisma(prisma, tenantId);
    const vehicle = await db.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2019,
        vin: `VIN-3137-${tenantId}`,
        customer_id: customerId,
      },
    });
    const workshopOrder = await post('/api/workshop/orders', {
      customerId,
      vehicleId: vehicle.id,
      odometer: 1000,
      fuelLevel: 50,
    }).expect(201);
    const workshopOrderId = workshopOrder.body.id as string;
    const task = await post(`/api/workshop/orders/${workshopOrderId}/tasks`, {
      title: 'Oil service',
    }).expect(201);
    await request(app.getHttpServer())
      .patch(
        `/api/workshop/orders/${workshopOrderId}/tasks/${task.body.id}/line-items`,
      )
      .set('Authorization', owner)
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'PART',
            itemNo: 'OF-3137',
            description: 'Oil filter',
            qty: 20,
            unitPrice: 74.9,
            catalogItemId: itemId,
          },
        ],
      })
      .expect(200);

    const demand = await get(
      `/api/parts-requisitions/shortages?workshopOrderId=${workshopOrderId}`,
      sales,
    ).expect(200);
    expect(Number(demand.body.data[0].suggestedUnitCost)).toBe(33.5);
  });

  it('WHEN a mechanic login asks for part costs THEN the answer is 403', async () => {
    const tenant = await prisma.tenant.findUniqueOrThrow({
      where: { id: tenantId },
    });
    const tech = await createMemberBearer(
      prisma,
      app.get(AuthService),
      { tenantId, tenantName: tenant.name } as never,
      'TECH',
    );
    for (const url of [
      `/api/purchase-order-part-costs?itemIds=${itemId}`,
      `/api/purchase-invoice-part-costs?itemIds=${itemId}`,
    ]) {
      await get(url, tech).expect(403);
    }
  });

  it('WHEN the sales member has the Teiledienst function THEN the prices show, and a function in another tenant does not count', async () => {
    const user = await prisma.user.findFirstOrThrow({
      where: { firebaseUid: `e2e-sales-${tenantId}` },
      select: { id: true },
    });
    const other = await createTestTenant(prisma, 'aut3137-b');
    await seedTestEmployee(createTenantAwarePrisma(prisma, other.tenantId), {
      tenantId: other.tenantId,
      name: 'Parts elsewhere',
      role: 'PARTS_CLERK',
      userId: user.id,
    });
    const without = await get(`/api/inventory/${itemId}`, sales).expect(200);
    expect(without.body).not.toHaveProperty('cost_price');

    await seedTestEmployee(createTenantAwarePrisma(prisma, tenantId), {
      tenantId,
      name: 'Parts here',
      role: 'PARTS_CLERK',
      userId: user.id,
    });
    const granted = await get(`/api/inventory/${itemId}`, sales).expect(200);
    expect(granted.body.cost_price).toBe(33.5);
    const protocol = await get(
      `/api/inventory-counts/${countId}/protocol`,
      sales,
    ).expect(200);
    expect(protocol.body.valuesVisible).toBe(true);
    expect(protocol.body.lines[0].unitValue).toEqual(expect.any(String));
    await cleanupTestTenantGraph(prisma, other.tenantId);
  });
});
