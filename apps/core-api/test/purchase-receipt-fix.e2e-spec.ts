import { createE2eApp } from './helpers/e2e-suite.js';
import { AuthService } from '../src/auth/auth.service.js';

import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { normalizeVehicleMakeAlias } from '../src/catalog/vehicle-make-alias.util.js';
import { createTenantAwarePrisma, createTestAuthToken, createTestTenant } from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Purchase Receipt Fix Verification (e2e)', () => {
  let app: INestApplication;
  let authToken: string;
  let prisma: PrismaService;
  let vendorId: string;
  let catalogItemId: string;
  let tenantId: string;

  beforeAll(async () => {
    app = await createE2eApp();

    prisma = app.get<PrismaService>(PrismaService);

    const testTenant = await createTestTenant(prisma);
    tenantId = testTenant.tenantId;
    prisma = createTenantAwarePrisma(prisma, testTenant.tenantId);
    authToken = createTestAuthToken(app.get(AuthService), testTenant);

    // Clean up test data using TRUNCATE CASCADE to avoid FK hell
    try {
      await prisma.$executeRawUnsafe(`
            TRUNCATE TABLE 
                "inventory_transactions",
                "inventory_stocks",
                "purchase_invoice_lines",
                "purchase_invoices",
                "purchase_order_items",
                "purchase_orders",
                "vendors",
                "invoice_items",
                "invoices",
                "catalog_items",
                "storage_locations",
                "brands"
            CASCADE;
        `);
    } catch (error) {
      console.error('Cleanup failed:', error);
      throw error; // Fail early
    }

    // Create test brand
    const brandName = 'TestBrand-' + Date.now();
    const brand = await prisma.brand.create({
      data: {
        tenant_id: tenantId,
        name: brandName,
        normalized_name: normalizeVehicleMakeAlias(brandName),
      },
    });

    // Create test vendor
    const vendor = await prisma.vendor.create({
      data: {
        tenant_id: tenantId,
        name: 'Test Vendor Fix',
        email: 'test-fix-' + Date.now() + '@vendor.com',
        account_number: 'TEST-' + Date.now(),
        supportedBrands: {
          connect: { id: brand.id },
        },
      },
    });
    vendorId = vendor.id;

    // Create test catalog item
    const item = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: 'TEST-FIX-001-' + Date.now(),
        name: 'Test Part Fix',
        unit: 'pcs',
        cost_price: 10.0,
        retail_price: 20.0,
      },
    });
    catalogItemId = item.id;
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  describe('Receipt Flow with Inventory Stock Fix', () => {
    it('should successfully receive items and CREATE inventory stock (first receipt)', async () => {
      // 1. Create PO
      const poResponse = await request(app.getHttpServer())
        .post('/api/purchase-orders')
          .set('Authorization', `Bearer ${authToken}`)
        .send({
          vendorId: vendorId,
          items: [
            {
              catalogItemId: catalogItemId,
              quantity: 10,
              unitCost: 10,
            },
          ],
        })
        .expect(201);

      const poId = poResponse.body.id;
      const poItemId = poResponse.body.items[0].id;

      // 2. Receive 5 items (PARTIAL)
      await request(app.getHttpServer())
        .post(`/api/purchase-orders/${poId}/receive`)
          .set('Authorization', `Bearer ${authToken}`)
        .send({
          items: [
            {
              itemId: poItemId,
              quantity: 5,
            },
          ],
        })
        .expect(201);

      // 3. Verify InventoryStock was created
      const stock = await prisma.inventoryStock.findFirst({
        where: { catalog_item_id: catalogItemId },
      });

      expect(stock).toBeDefined();
      expect(Number(stock?.quantity_on_hand)).toBe(5);
    });

    it('should successfully receive additional items and UPDATE inventory stock (second receipt)', async () => {
      // Create a fresh catalog item for this test to ensure isolation
      const freshItem = await prisma.catalogItem.create({
        data: {
          tenant_id: tenantId,
          sku: 'TEST-FIX-002-' + Date.now(),
          name: 'Test Part Fix 2',
          unit: 'pcs',
          cost_price: 15.0,
          retail_price: 30.0,
        },
      });
      const freshItemId = freshItem.id;

      // 1. Create first PO and receive 5 items to establish initial stock
      const po1Response = await request(app.getHttpServer())
        .post('/api/purchase-orders')
          .set('Authorization', `Bearer ${authToken}`)
        .send({
          vendorId: vendorId,
          items: [
            {
              catalogItemId: freshItemId,
              quantity: 5,
              unitCost: 15,
            },
          ],
        })
        .expect(201);

      await request(app.getHttpServer())
        .post(`/api/purchase-orders/${po1Response.body.id}/receive`)
          .set('Authorization', `Bearer ${authToken}`)
        .send({
          items: [{ itemId: po1Response.body.items[0].id, quantity: 5 }],
        })
        .expect(201);

      // 2. Create another PO and receive more items for the same catalog item
      const po2Response = await request(app.getHttpServer())
        .post('/api/purchase-orders')
          .set('Authorization', `Bearer ${authToken}`)
        .send({
          vendorId: vendorId,
          items: [
            {
              catalogItemId: freshItemId,
              quantity: 5,
              unitCost: 15,
            },
          ],
        })
        .expect(201);

      const po2Id = po2Response.body.id;

      // Receive 5 more items
      await request(app.getHttpServer())
        .post(`/api/purchase-orders/${po2Id}/receive`)
          .set('Authorization', `Bearer ${authToken}`)
        .send({
          items: [
            {
              itemId: po2Response.body.items[0].id,
              quantity: 5,
            },
          ],
        })
        .expect(201);

      // 3. Verify InventoryStock was updated (5 from first receipt + 5 from second = 10)
      const stock = await prisma.inventoryStock.findFirst({
        where: { catalog_item_id: freshItemId },
      });

      expect(stock).toBeDefined();
      expect(Number(stock?.quantity_on_hand)).toBe(10);
    });
  });

  describe('Item amount caps (AUT-1571)', () => {
    it('rejects huge quantity/unit cost with 400 on create, add and update', async () => {
      const auth = { Authorization: `Bearer ${authToken}` };
      const item = { catalogItemId, quantity: 1, unitCost: 1 };
      const create = (items: unknown[]) =>
        request(app.getHttpServer())
          .post('/api/purchase-orders')
          .set(auth)
          .send({ vendorId, items });

      const bad = await create([{ ...item, quantity: 100000000 }]).expect(400);
      expect(bad.body.code).toBe('PURCHASE_ORDER_QTY_TOO_LARGE');
      const bad2 = await create([{ ...item, unitCost: 99999999999 }]).expect(400);
      expect(bad2.body.code).toBe('PURCHASE_ORDER_UNIT_COST_TOO_LARGE');

      const po = await create([item]).expect(201);
      const add = await request(app.getHttpServer())
        .post(`/api/purchase-orders/${po.body.id}/items`)
        .set(auth)
        .send({ items: [{ ...item, quantity: 100000000 }] })
        .expect(400);
      expect(add.body.code).toBe('PURCHASE_ORDER_QTY_TOO_LARGE');
      const upd = await request(app.getHttpServer())
        .patch(`/api/purchase-orders/${po.body.id}/items/${po.body.items[0].id}`)
        .set(auth)
        .send({ unitCost: 99999999999 })
        .expect(400);
      expect(upd.body.code).toBe('PURCHASE_ORDER_UNIT_COST_TOO_LARGE');
    });
  });
});
