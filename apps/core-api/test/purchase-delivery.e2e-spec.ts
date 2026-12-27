import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createSiteMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

interface Line {
  id: string;
  catalog_item_id: string;
  quantity_received: string;
}
interface Order {
  id: string;
  order_number: string;
  status: string;
  items: Line[];
}

describe('Purchase delivery across orders (AUT-3300, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let siteId: string;
  let auth = '';
  let otherAuth = '';
  let accountingAuth = '';
  let techAuth = '';
  let vendorId: string;
  let otherVendorId: string;
  let brakeId: string;
  let filterId: string;
  let binId: string;
  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get<PrismaService>(PrismaService);
    const authService = app.get(AuthService);
    const tenant = await createTestTenant(basePrisma);
    const other = await createTestTenant(basePrisma);
    tenantId = tenant.tenantId;
    otherTenantId = other.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    auth = `Bearer ${createTestAuthToken(authService, tenant)}`;
    otherAuth = `Bearer ${createTestAuthToken(authService, other)}`;
    accountingAuth = await createSiteMemberBearer(basePrisma, authService, tenant, 'ACCOUNTING', siteId);
    techAuth = await createSiteMemberBearer(basePrisma, authService, tenant, 'TECH', siteId);

    const vendor = (name: string) => prisma.vendor.create({ data: { tenant_id: tenantId, name } });
    vendorId = (await vendor('Nordstern')).id;
    otherVendorId = (await vendor('Südwind')).id;
    const part = (sku: string) =>
      prisma.catalogItem.create({
        data: { tenant_id: tenantId, sku, name: sku, retail_price: 20, ean: `40066330${sku.length}0017` },
      });
    brakeId = (await part('BRK-1')).id;
    filterId = (await part('FILTER-22')).id;

    const warehouse = await prisma.storageLocation.create({
      data: { tenant_id: tenantId, site_id: siteId, name: 'Hauptlager', code: 'HL', type: 'warehouse' },
    });
    binId = (
      await prisma.storageLocation.create({
        data: { tenant_id: tenantId, site_id: siteId, name: 'Fach A1', code: 'A-01', type: 'bin', parent_id: warehouse.id },
      })
    ).id;
    await prisma.catalogItemDefaultLocation.create({
      data: { tenant_id: tenantId, site_id: siteId, catalog_item_id: brakeId, location_id: binId },
    });
  });

  afterAll(async () => {
    for (const id of [tenantId, otherTenantId]) {
      if (id) await cleanupTestTenantGraph(basePrisma, id);
    }
    await teardownTestApp(app, basePrisma);
  });

  async function createOrder(catalogItemId: string, quantity: number, vendor = vendorId): Promise<Order> {
    const res = await api()
      .post('/api/purchase-orders')
      .set('Authorization', auth)
      .send({ vendorId: vendor, items: [{ catalogItemId, quantity, unitCost: 5 }] })
      .expect(201);
    return res.body as Order;
  }
  const received = async (orderId: string) =>
    Number(
      (await prisma.purchaseOrderItem.findFirstOrThrow({ where: { tenant_id: tenantId, purchase_order_id: orderId } }))
        .quantity_received,
    );
  const line = (order: Order, quantity: number, extra: Record<string, unknown> = {}) => ({
    orderId: order.id,
    items: [{ itemId: order.items[0].id, quantity, ...extra }],
  });
  const book = (body: Record<string, unknown>, key?: string, bearer = auth) => {
    const req = api().post('/api/purchase-deliveries').set('Authorization', bearer);
    return (key ? req.set('Idempotency-Key', key) : req).send(body);
  };

  it('WHEN a supplier has open orders THEN the vendors, lines and target bins are listed for this tenant only', async () => {
    const first = await createOrder(brakeId, 3);
    const second = await createOrder(filterId, 4);

    const vendors = await api().get('/api/purchase-deliveries/vendors').set('Authorization', auth).expect(200);
    expect(vendors.body).toEqual([{ id: vendorId, name: 'Nordstern', openOrders: 2 }]);
    const foreign = await api().get('/api/purchase-deliveries/vendors').set('Authorization', otherAuth).expect(200);
    expect(foreign.body).toEqual([]);

    const open = await api()
      .get(`/api/purchase-deliveries/open?vendorId=${vendorId}`)
      .set('Authorization', auth)
      .expect(200);
    expect((open.body.orders as Order[]).map((order) => order.id)).toEqual([first.id, second.id]);
    expect(open.body.orders[0].items[0].catalog_item.ean).toBeTruthy();
    expect(open.body.targets.bins).toEqual([
      expect.objectContaining({ catalogItemId: brakeId, locationId: binId, code: 'A-01' }),
    ]);
    expect(open.body.targets.warehouses).toEqual([expect.objectContaining({ generalBinCode: 'HL-GEN' })]);

    const targets = await api()
      .get(`/api/purchase-deliveries/targets?orderId=${first.id}`)
      .set('Authorization', auth)
      .expect(200);
    expect(targets.body.bins).toHaveLength(1);
    const foreignOpen = await api()
      .get(`/api/purchase-deliveries/open?vendorId=${vendorId}`)
      .set('Authorization', otherAuth)
      .expect(200);
    expect(foreignOpen.body.orders).toEqual([]);
  });

  it('WHEN one delivery covers two orders THEN both book with one delivery note into the named bin, once per key', async () => {
    const first = await createOrder(brakeId, 2);
    const second = await createOrder(filterId, 2);
    const body = {
      vendorId,
      deliveryNoteNumber: 'LS-3300',
      orders: [line(first, 2, { locationId: binId }), line(second, 1)],
    };
    const key = randomUUID();

    const res = await book(body, key).expect(201);
    expect(res.body.orders).toHaveLength(2);
    await book(body, key).expect(201);

    expect(await received(first.id)).toBe(2);
    expect(await received(second.id)).toBe(1);
    const receipts = await prisma.purchaseReceipt.findMany({
      where: { tenant_id: tenantId, purchase_order_id: { in: [first.id, second.id] } },
    });
    expect(receipts.map((r) => r.delivery_note_number)).toEqual(['LS-3300', 'LS-3300']);
    const stock = await prisma.inventoryStock.findFirstOrThrow({
      where: { tenant_id: tenantId, catalog_item_id: brakeId, location_id: binId },
    });
    expect(Number(stock.quantity_on_hand)).toBe(2);

    // The same number again needs the member's confirmation.
    const third = await createOrder(filterId, 1);
    const again = { vendorId, deliveryNoteNumber: 'LS-3300', orders: [line(third, 1)] };
    const refused = await book(again).expect(409);
    expect(refused.body.code).toBe('DELIVERY_NOTE_ALREADY_BOOKED');
    await book({ ...again, confirmDuplicateDeliveryNote: true }).expect(201);
    expect(await received(third.id)).toBe(1);
  });

  it('WHEN one order of the delivery cannot book THEN nothing is booked', async () => {
    const first = await createOrder(brakeId, 2);
    const second = await createOrder(filterId, 2);

    // More than ordered without a decision.
    const over = await book({ vendorId, orders: [line(first, 1), line(second, 9)] }).expect(400);
    expect(over.body.code).toBe('PURCHASE_RECEIPT_EXCEEDS_REMAINING');
    // An order of another supplier.
    const foreignVendorOrder = await createOrder(brakeId, 1, otherVendorId);
    await book({ vendorId, orders: [line(first, 1), line(foreignVendorOrder, 1)] }).expect(404);
    // Another tenant.
    await book({ vendorId, orders: [line(first, 1)] }, undefined, otherAuth).expect(404);

    expect(await received(first.id)).toBe(0);
    expect(await received(second.id)).toBe(0);
    expect(await received(foreignVendorOrder.id)).toBe(0);
  });

  it.each(['ACCOUNTING', 'TECH'] as const)('answers 403 to %s on every delivery route', async (role) => {
    const bearer = role === 'ACCOUNTING' ? accountingAuth : techAuth;
    const order = await createOrder(brakeId, 1);
    const get = (path: string) => api().get(`/api/purchase-deliveries/${path}`).set('Authorization', bearer);
    await get('vendors').expect(403);
    await get(`open?vendorId=${vendorId}`).expect(403);
    await get(`targets?orderId=${order.id}`).expect(403);
    await book({ vendorId, orders: [line(order, 1)] }, undefined, bearer).expect(403);
    expect(await received(order.id)).toBe(0);
  });
});
