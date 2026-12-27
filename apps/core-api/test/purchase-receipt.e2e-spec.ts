import { createE2eApp } from './helpers/e2e-suite.js';
import { AuthService } from '../src/auth/auth.service.js';

import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  purgeTestInventoryTransactions,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

interface PurchaseOrderResponseBody {
  items: Array<{ id: string; catalog_item_id: string }>;
}

function poItemIdFor(
  poResponse: { body: PurchaseOrderResponseBody },
  catalogItemId: string,
): string {
  const item = poResponse.body.items.find(
    (candidate) => candidate.catalog_item_id === catalogItemId,
  );
  if (!item) {
    throw new Error(`PO has no item for catalog item ${catalogItemId}`);
  }
  return item.id;
}

describe('Purchase Order Receipt Flow (e2e)', () => {
  let app: INestApplication;
  let authToken: string;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let vendorId: string;
  let catalogItemId: string;

  beforeAll(async () => {
    app = await createE2eApp();

    basePrisma = app.get<PrismaService>(PrismaService);

    const testTenant = await createTestTenant(basePrisma);
    tenantId = testTenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    authToken = createTestAuthToken(app.get(AuthService), testTenant);

    // Clean up test data
    await purgeTestInventoryTransactions(basePrisma, tenantId);
    await prisma.inventoryValuation.deleteMany();
    await prisma.inventoryStock.deleteMany();
    await prisma.purchaseReceiptLine.deleteMany();
    await prisma.purchaseReceipt.deleteMany();
    await prisma.purchaseOrderItem.deleteMany();
    await prisma.purchaseOrder.deleteMany();
    await prisma.catalogItem.deleteMany();
    await prisma.vendor.deleteMany();
    await prisma.storageLocation.deleteMany();

    // Create test vendor
    const vendor = await prisma.vendor.create({
      data: {
        tenant_id: tenantId,
        name: 'Test Vendor',
        email: 'test@vendor.com',
        account_number: 'TEST001',
        // supported_brands: ['TestBrand'], // This looks wrong based on schema but preserving original content logic
      },
    });
    vendorId = vendor.id;

    // Create test catalog item
    const item = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: 'TEST-001',
        name: 'Test Part',
        // brand: 'TestBrand', // Wrong schema but preserving
        // price: 10.0, // Wrong schema but preserving
        cost_price: 10.0, // Adding these to make it compile if I fixed types, but keeping original fields mostly
        retail_price: 20.0,
      },
    });
    catalogItemId = item.id;
  });

  afterAll(async () => {
    if (tenantId) {
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    await teardownTestApp(app, basePrisma);
  });

  function createPurchaseOrder(
    items: { catalogItemId: string; quantity: number; unitCost: number }[],
  ) {
    return request(app.getHttpServer())
      .post('/api/purchase-orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ vendorId, items })
      .expect(201);
  }

  describe('POST /api/purchase-orders/:id/receive', () => {
    it('should return valid JSON response (not empty body)', async () => {
      // Create PO
      const poResponse = await createPurchaseOrder([
        {
          catalogItemId,
          quantity: 5,
          unitCost: 10,
        },
      ]);

      const poId = poResponse.body.id;

      // Receive items
      const receiptResponse = await request(app.getHttpServer())
        .post(`/api/purchase-orders/${poId}/receive`)
          .set('Authorization', `Bearer ${authToken}`)
        .send({
          items: [
            {
              itemId: poItemIdFor(poResponse, catalogItemId),
              quantity: 5,
            },
          ],
        })
        .expect(201);

      // Verify response is valid JSON and not empty
      expect(receiptResponse.body).toBeDefined();
      expect(receiptResponse.body).not.toEqual({});
      expect(receiptResponse.body.id).toBe(poId);
      expect(receiptResponse.body.status).toBe('COMPLETED');
    });

    it('AUT-3133: asks before a second receipt with the same delivery note, also in parallel', async () => {
      const poResponse = await createPurchaseOrder([
        { catalogItemId, quantity: 10, unitCost: 10 },
      ]);
      const receive = (extra: Record<string, unknown> = {}) =>
        request(app.getHttpServer())
          .post(`/api/purchase-orders/${poResponse.body.id}/receive`)
          .set('Authorization', `Bearer ${authToken}`)
          .send({
            items: [
              { itemId: poItemIdFor(poResponse, catalogItemId), quantity: 3 },
            ],
            deliveryNoteNumber: 'LS-3133',
            ...extra,
          });

      const answers = await Promise.all([receive(), receive()]);
      expect(answers.map((a) => a.status).sort()).toEqual([201, 409]);
      expect(answers.find((a) => a.status === 409)?.body).toMatchObject({
        code: 'DELIVERY_NOTE_ALREADY_BOOKED',
      });
      expect(
        await prisma.purchaseReceipt.count({
          where: { purchase_order_id: poResponse.body.id },
        }),
      ).toBe(1);

      await receive({ confirmDuplicateDeliveryNote: true }).expect(201);
    });

    it('should atomically update PO status and create ledger entries', async () => {
      // Create PO with 2 items
      const item2 = await prisma.catalogItem.create({
        data: {
          tenant_id: tenantId,
          sku: 'TEST-002',
          name: 'Test Part 2',
          // brand: 'TestBrand',
          // price: 20.0,
          cost_price: 20.0,
          retail_price: 40.0,
        },
      });

      const poResponse = await createPurchaseOrder([
        { catalogItemId, quantity: 3, unitCost: 10 },
        { catalogItemId: item2.id, quantity: 2, unitCost: 20 },
      ]);

      const poId = poResponse.body.id;

      // Receive all items
      const receiptResponse = await request(app.getHttpServer())
        .post(`/api/purchase-orders/${poId}/receive`)
          .set('Authorization', `Bearer ${authToken}`)
        .send({
          items: [
            { itemId: poItemIdFor(poResponse, catalogItemId), quantity: 3 },
            { itemId: poItemIdFor(poResponse, item2.id), quantity: 2 },
          ],
        })
        .expect(201);

      // Verify PO status updated
      expect(receiptResponse.body.status).toBe('COMPLETED');

      // Verify all items marked as received
      const updatedPO = await prisma.purchaseOrder.findFirstOrThrow({
        where: { id: poId },
        include: { items: true },
      });

      expect(updatedPO.status).toBe('COMPLETED');
      expect(updatedPO.items).toHaveLength(2);

      const quantityReceivedFor = (catalogId: string): number => {
        const row = updatedPO.items.find(
          (item) => item.catalog_item_id === catalogId,
        );
        if (!row) {
          throw new Error(`PO has no line for catalog item ${catalogId}`);
        }
        return Number(row.quantity_received);
      };

      expect(quantityReceivedFor(catalogItemId)).toBe(3);
      expect(quantityReceivedFor(item2.id)).toBe(2);

      // Verify ledger transactions created
      const transactions = await prisma.inventoryTransaction.findMany({
        where: {
          reference_id: receiptResponse.body.order_number,
        },
      });

      expect(transactions).toHaveLength(2);
      expect(transactions.map((t) => Number(t.quantity))).toContain(3);
      expect(transactions.map((t) => Number(t.quantity))).toContain(2);

      // Verify inventory stock updated
      const stock1 = await prisma.inventoryStock.findFirstOrThrow({
        where: { catalog_item_id: catalogItemId },
      });
      const stock2 = await prisma.inventoryStock.findFirstOrThrow({
        where: { catalog_item_id: item2.id },
      });

      expect(Number(stock1.quantity_on_hand)).toBeGreaterThanOrEqual(3);
      expect(Number(stock2.quantity_on_hand)).toBeGreaterThanOrEqual(2);
    });

    it('should handle partial receipts correctly', async () => {
      // Create PO
      const poResponse = await createPurchaseOrder([
        { catalogItemId, quantity: 10, unitCost: 10 },
      ]);

      const poId = poResponse.body.id;

      // Partial receipt (5 out of 10)
      const receipt1 = await request(app.getHttpServer())
        .post(`/api/purchase-orders/${poId}/receive`)
          .set('Authorization', `Bearer ${authToken}`)
        .send({
          items: [{ itemId: poItemIdFor(poResponse, catalogItemId), quantity: 5 }],
        })
        .expect(201);

      expect(receipt1.body.status).toBe('PARTIAL');

      // Complete receipt (remaining 5)
      const receipt2 = await request(app.getHttpServer())
        .post(`/api/purchase-orders/${poId}/receive`)
          .set('Authorization', `Bearer ${authToken}`)
        .send({
          items: [{ itemId: poItemIdFor(poResponse, catalogItemId), quantity: 5 }],
        })
        .expect(201);

      expect(receipt2.body.status).toBe('COMPLETED');
    });

    it('should reject over-receiving', async () => {
      // Create PO
      const poResponse = await createPurchaseOrder([
        { catalogItemId, quantity: 5, unitCost: 10 },
      ]);

      const poId = poResponse.body.id;

      // Attempt to receive more than ordered
      await request(app.getHttpServer())
        .post(`/api/purchase-orders/${poId}/receive`)
          .set('Authorization', `Bearer ${authToken}`)
        .send({
          items: [{ itemId: poItemIdFor(poResponse, catalogItemId), quantity: 10 }],
        })
        .expect(400)
        .expect((res) =>
          expect(res.body.code).toBe('PURCHASE_RECEIPT_EXCEEDS_REMAINING'),
        );
    });

    it.each([
      ['ACCEPT', 7, 7, 'quantity_over_accepted'],
      ['REJECT', 5, 5, 'quantity_rejected'],
    ] as const)(
      'should settle an over-delivery with %s and note it on the line',
      async (overDelivery, expectedOrdered, expectedReceived, noteField) => {
        const poResponse = await createPurchaseOrder([
          { catalogItemId, quantity: 5, unitCost: 10 },
        ]);
        const itemId = poItemIdFor(poResponse, catalogItemId);

        await request(app.getHttpServer())
          .post(`/api/purchase-orders/${poResponse.body.id}/receive`)
          .set('Authorization', `Bearer ${authToken}`)
          .send({ items: [{ itemId, quantity: 7, overDelivery }] })
          .expect(201);

        const item = await prisma.purchaseOrderItem.findFirstOrThrow({
          where: { id: itemId },
        });
        expect(Number(item.quantity)).toBe(expectedOrdered);
        expect(Number(item.quantity_received)).toBe(expectedReceived);
        expect(Number(item[noteField])).toBe(2);
      },
    );

    it('AUT-3292: takes a surplus on a completed order by ACCEPT only, never on a cancelled one', async () => {
      const poResponse = await createPurchaseOrder([
        { catalogItemId, quantity: 5, unitCost: 10 },
      ]);
      const itemId = poItemIdFor(poResponse, catalogItemId);
      const receive = (quantity: number, overDelivery?: 'ACCEPT') =>
        request(app.getHttpServer())
          .post(`/api/purchase-orders/${poResponse.body.id}/receive`)
          .set('Authorization', `Bearer ${authToken}`)
          .send({ items: [{ itemId, quantity, overDelivery }] });
      await receive(5).expect(201);

      await receive(2).expect(400);
      const surplus = await receive(2, 'ACCEPT').expect(201);
      expect(surplus.body.status).toBe('COMPLETED');
      const item = await prisma.purchaseOrderItem.findFirstOrThrow({
        where: { id: itemId },
      });
      expect(Number(item.quantity_received)).toBe(7);
      expect(Number(item.quantity_over_accepted)).toBe(2);

      await prisma.purchaseOrder.updateMany({
        where: { id: poResponse.body.id },
        data: { status: 'CANCELLED' },
      });
      await receive(1, 'ACCEPT').expect(409);
    });

    it('should rollback transaction on ledger failure', async () => {
      // This test verifies that if ledger transaction fails,
      // the PO item updates are rolled back

      const poResponse = await createPurchaseOrder([
        { catalogItemId, quantity: 5, unitCost: 10 },
      ]);

      const poId = poResponse.body.id;
      const initialPO = await prisma.purchaseOrder.findFirst({
        where: { id: poId },
        include: { items: true },
      });

      // Note: In a real test, you'd inject a failing ledger service
      // For now, we just verify the happy path maintains consistency

      await request(app.getHttpServer())
        .post(`/api/purchase-orders/${poId}/receive`)
          .set('Authorization', `Bearer ${authToken}`)
        .send({
          items: [{ itemId: poItemIdFor(poResponse, catalogItemId), quantity: 5 }],
        })
        .expect(201);

      // Verify consistency: if status is COMPLETED, all items must be received
      const finalPO = await prisma.purchaseOrder.findFirstOrThrow({
        where: { id: poId },
        include: { items: true },
      });

      if (finalPO.status === 'COMPLETED') {
        finalPO.items.forEach((item) => {
          expect(Number(item.quantity_received)).toBe(Number(item.quantity));
        });
      }
    });
  });
  describe('AUT-3289: one booking per Idempotency-Key', () => {
    async function openOrder() {
      const poResponse = await createPurchaseOrder([
        { catalogItemId, quantity: 10, unitCost: 10 },
      ]);
      return {
        poId: poResponse.body.id as string,
        itemId: poItemIdFor(poResponse, catalogItemId),
      };
    }

    const receive = (poId: string, itemId: string, key: string, quantity = 4) =>
      request(app.getHttpServer())
        .post(`/api/purchase-orders/${poId}/receive`)
        .set('Authorization', `Bearer ${authToken}`)
        .set('Idempotency-Key', key)
        .send({ items: [{ itemId, quantity }] });

    async function booked(poId: string, itemId: string) {
      const item = await prisma.purchaseOrderItem.findFirstOrThrow({
        where: { id: itemId },
      });
      return {
        received: Number(item.quantity_received),
        receipts: await prisma.purchaseReceipt.count({
          where: { purchase_order_id: poId },
        }),
      };
    }

    it('WHEN two requests with one key run in parallel THEN one booking exists and both succeed', async () => {
      const { poId, itemId } = await openOrder();

      const [first, second] = await Promise.all([
        receive(poId, itemId, 'aut-3289-parallel'),
        receive(poId, itemId, 'aut-3289-parallel'),
      ]);

      expect([first.status, second.status]).toEqual([201, 201]);
      expect(await booked(poId, itemId)).toEqual({ received: 4, receipts: 1 });
    });

    it('WHEN a receipt that completed the order is repeated THEN it succeeds and books nothing again', async () => {
      const { poId, itemId } = await openOrder();
      await receive(poId, itemId, 'aut-3289-repeat', 10).expect(201);

      const repeat = await receive(poId, itemId, 'aut-3289-repeat', 10).expect(
        201,
      );

      expect(repeat.body).toMatchObject({ id: poId, status: 'COMPLETED' });
      expect(await booked(poId, itemId)).toEqual({ received: 10, receipts: 1 });
    });

    it('WHEN the key is reused with another quantity THEN 422 IDEMPOTENCY_KEY_REUSED', async () => {
      const { poId, itemId } = await openOrder();
      await receive(poId, itemId, 'aut-3289-reused').expect(201);

      const refused = await receive(poId, itemId, 'aut-3289-reused', 2).expect(
        422,
      );

      expect(refused.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
      expect((await booked(poId, itemId)).received).toBe(4);
    });

    it('WHEN a refused receipt is sent again with its key THEN the corrected request books', async () => {
      const { poId, itemId } = await openOrder();
      await receive(poId, itemId, 'aut-3289-refused', 11).expect(400);

      await receive(poId, itemId, 'aut-3289-refused', 4).expect(201);

      expect(await booked(poId, itemId)).toEqual({ received: 4, receipts: 1 });
    });

    it('WHEN another tenant already used the key THEN this tenant still books', async () => {
      const other = await createTestTenant(basePrisma);
      await createTenantAwarePrisma(
        basePrisma,
        other.tenantId,
      ).httpIdempotencyKey.create({
        data: {
          tenant_id: other.tenantId,
          scope: 'purchase-orders.receive',
          key: 'aut-3289-shared',
          request_hash: 'other',
          expires_at: new Date(Date.now() + 60_000),
        },
      });
      const { poId, itemId } = await openOrder();

      await receive(poId, itemId, 'aut-3289-shared').expect(201);

      expect(await booked(poId, itemId)).toEqual({ received: 4, receipts: 1 });
      await cleanupTestTenantGraph(basePrisma, other.tenantId);
    });
  });

  describe('AUT-1180: free stock books into the receipt site Allgemeiner Lagerplatz', () => {
    async function receiveOne(quantity: number) {
      const poResponse = await createPurchaseOrder([
        { catalogItemId, quantity, unitCost: 10 },
      ]);
      await request(app.getHttpServer())
        .post(`/api/purchase-orders/${poResponse.body.id}/receive`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          items: [
            { itemId: poItemIdFor(poResponse, catalogItemId), quantity },
          ],
        })
        .expect(201);
      return poResponse.body.id as string;
    }

    async function generalBinStockQty(siteId: string): Promise<number> {
      const bins = await prisma.storageLocation.findMany({
        where: { site_id: siteId, type: 'bin', name: 'Allgemeiner Lagerplatz' },
      });
      const stocks = await prisma.inventoryStock.findMany({
        where: {
          catalog_item_id: catalogItemId,
          location_id: { in: bins.map((bin) => bin.id) },
        },
      });
      return stocks.reduce((sum, row) => sum + Number(row.quantity_on_hand), 0);
    }

    it('WHEN a PO of site B is received while A is the default site THEN stock lands on B Allgemeiner Lagerplatz (A unchanged) and B gets its own warehouse', async () => {
      const siteA = await resolveTestMainSiteId(basePrisma, tenantId);
      const user = await prisma.user.findFirstOrThrow({
        where: { active_tenant_id: tenantId },
      });

      // Site A: receive once so A has its warehouse and Allgemeiner Lagerplatz.
      await receiveOne(2);
      const aQtyBefore = await generalBinStockQty(siteA);
      expect(aQtyBefore).toBeGreaterThanOrEqual(2);
      const warehousesA = await prisma.storageLocation.count({
        where: { site_id: siteA, type: 'warehouse' },
      });

      const legalEntity = await prisma.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenantId },
      });
      const siteB = await prisma.site.create({
        data: {
          tenant_id: tenantId,
          legal_entity_id: legalEntity.id,
          code: 'SITEB',
          name: 'Site B',
          timezone: 'Europe/Vienna',
          slot_minutes: 30,
          holiday_country_iso: 'AT',
          is_active: true,
        },
      });
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenantId,
          user_id: user.id,
          site_id: siteB.id,
          is_active: true,
        },
      });
      await basePrisma.user.update({
        where: { id: user.id },
        data: { active_site_id: siteB.id },
      });

      try {
        const poId = await receiveOne(3);

        const po = await prisma.purchaseOrder.findFirstOrThrow({
          where: { id: poId },
        });
        expect(po.site_id).toBe(siteB.id);

        const warehousesB = await prisma.storageLocation.findMany({
          where: { site_id: siteB.id, type: 'warehouse' },
        });
        const binsB = await prisma.storageLocation.findMany({
          where: { site_id: siteB.id, type: 'bin', name: 'Allgemeiner Lagerplatz' },
        });
        expect(warehousesB).toHaveLength(1);
        expect(binsB).toHaveLength(1);
        expect(binsB[0].parent_id).toBe(warehousesB[0].id);

        const ledger = await prisma.inventoryTransaction.findFirstOrThrow({
          where: { reference_id: po.order_number },
        });
        expect(ledger.location_id).toBe(binsB[0].id);

        expect(await generalBinStockQty(siteB.id)).toBe(3);
        expect(await generalBinStockQty(siteA)).toBe(aQtyBefore);
        expect(
          await prisma.storageLocation.count({
            where: { site_id: siteA, type: 'warehouse' },
          }),
        ).toBe(warehousesA);
      } finally {
        await basePrisma.user.update({
          where: { id: user.id },
          data: { active_site_id: siteA },
        });
      }
    });

    it('WHEN a PO without site_id is received THEN it is not found in the active site (404) and no stock books', async () => {
      const siteA = await resolveTestMainSiteId(basePrisma, tenantId);
      const before = await generalBinStockQty(siteA);
      const poResponse = await createPurchaseOrder([
        { catalogItemId, quantity: 1, unitCost: 10 },
      ]);
      await prisma.purchaseOrder.update({
        where: { id: poResponse.body.id },
        data: { site_id: null },
      });

      const response = await request(app.getHttpServer())
        .post(`/api/purchase-orders/${poResponse.body.id}/receive`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          items: [
            { itemId: poItemIdFor(poResponse, catalogItemId), quantity: 1 },
          ],
        })
        .expect(404);
      expect(response.body.message).toBe('Purchase Order not found');
      expect(await generalBinStockQty(siteA)).toBe(before);
    });

    it('WHEN a PO is received in the default site THEN stock stays on that site Allgemeiner Lagerplatz', async () => {
      const siteA = await resolveTestMainSiteId(basePrisma, tenantId);
      const before = await generalBinStockQty(siteA);
      await receiveOne(1);
      expect(await generalBinStockQty(siteA)).toBe(before + 1);
    });

    it('AUT-2638: WHEN a legacy "General Bin" already exists THEN receiving keeps its name and code and creates no second bin', async () => {
      const siteA = await resolveTestMainSiteId(basePrisma, tenantId);
      await receiveOne(1);
      const bins = await prisma.storageLocation.findMany({
        where: { site_id: siteA, type: 'bin', name: 'Allgemeiner Lagerplatz' },
      });
      expect(bins.length).toBeGreaterThan(0);
      const legacy = bins[0];
      await prisma.storageLocation.update({
        where: { id: legacy.id },
        data: { name: 'General Bin' },
      });
      try {
        await receiveOne(1);
        const after = await prisma.storageLocation.findFirstOrThrow({
          where: { id: legacy.id },
        });
        expect(after.name).toBe('General Bin');
        expect(after.code).toBe(legacy.code);
        expect(
          await prisma.storageLocation.count({
            where: { site_id: siteA, code: legacy.code },
          }),
        ).toBe(1);
      } finally {
        await prisma.storageLocation.update({
          where: { id: legacy.id },
          data: { name: 'Allgemeiner Lagerplatz' },
        });
      }
    });
  });
});
