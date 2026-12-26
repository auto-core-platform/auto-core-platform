import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  LocationType,
  StockAdjustmentReason,
  TenantMemberRole,
  TransactionType,
} from '@prisma/client';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  PermissionResolver,
  legacyAccessOfRole,
} from '../src/permissions/permission-resolver.js';
import {
  cleanupTestTenantGraph,
  createTestAuthToken,
  createTestTenant,
  createTenantAwarePrisma,
  resolveTestMainSiteId,
  runWithTenantContext,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Inventory item mutations (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let authTokenAdmin: string;
  let testTenant: Awaited<ReturnType<typeof createTestTenant>>;
  let catalogItemId: string;
  let binLocationId: string;
  let siteId: string;
  let adminUserId: string;

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    testTenant = await createTestTenant(prisma, 'inventory-mutations');
    tenantId = testTenant.tenantId;
    authTokenAdmin = createTestAuthToken(app.get(AuthService), testTenant);
    const adminUser = await prisma.user.findUniqueOrThrow({
      where: { firebaseUid: testTenant.firebaseUid },
      select: { id: true },
    });
    adminUserId = adminUser.id;

    const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
    siteId = await resolveTestMainSiteId(prisma, tenantId);
    const catalogItem = await tenantPrisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: 'DEMO-PART-001',
        name: 'Demo filter',
        cost_price: 4.5,
        retail_price: 9.99,
        unit: 'pcs',
      },
    });
    catalogItemId = catalogItem.id;

    const warehouse = await tenantPrisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        code: 'WH-DEMO-01',
        name: 'Demo warehouse',
        type: LocationType.warehouse,
        site_id: siteId,
      },
    });
    const bin = await tenantPrisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        code: 'BIN-DEMO-01',
        name: 'Demo bin A1',
        type: LocationType.bin,
        site_id: siteId,
        parent_id: warehouse.id,
      },
    });
    binLocationId = bin.id;
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    if (tenantId) {
      await cleanupTestTenantGraph(prisma, tenantId);
      tenantId = '';
    }
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  const readLedger = (query: Record<string, string> = {}, status = 200) =>
    request(app.getHttpServer())
      .get(`/api/inventory/${catalogItemId}/history`)
      .query(query)
      .set('Authorization', `Bearer ${authTokenAdmin}`)
      .expect(status);

  const adjustStock = (body: Record<string, unknown>, status = 204) =>
    request(app.getHttpServer())
      .post(`/api/inventory/${catalogItemId}/adjust`)
      .set('Authorization', `Bearer ${authTokenAdmin}`)
      .send({ locationId: binLocationId, ...body })
      .expect(status);

  it('receives stock and exposes the ledger entry', async () => {
    await request(app.getHttpServer())
      .post(`/api/inventory/${catalogItemId}/receive`)
      .set('Authorization', `Bearer ${authTokenAdmin}`)
      .send({ locationId: binLocationId, quantity: 3 })
      .expect(204);

    const history = await readLedger();

    expect(history.body.data[0]).toMatchObject({
      type: 'PURCHASE_RECEIPT',
      quantity: '3',
      reference_id: 'manual-receipt',
      balance_after: '3',
    });
    expect(JSON.stringify(history.body)).not.toContain('@');
  });

  describe('delivery note booked twice (AUT-3133)', () => {
    const book = (body: Record<string, unknown>, key?: string) => {
      const pending = request(app.getHttpServer())
        .post(`/api/inventory/${catalogItemId}/receive`)
        .set('Authorization', `Bearer ${authTokenAdmin}`);
      if (key) pending.set('Idempotency-Key', key);
      return pending.send({ locationId: binLocationId, quantity: 10, ...body });
    };
    const receipts = () =>
      createTenantAwarePrisma(prisma, tenantId).inventoryTransaction.count({
        where: { tenant_id: tenantId, item_id: catalogItemId },
      });

    it('WHEN the same request is sent twice THEN it books once', async () => {
      await book({ reference: 'LS 4711' }, 'aut3133-repeat').expect(204);
      await book({ reference: 'LS 4711' }, 'aut3133-repeat').expect(204);

      expect(await receipts()).toBe(1);
    });

    it('WHEN the number is booked again THEN date, quantity and person are named until it is confirmed', async () => {
      await runWithTenantContext(tenantId, () =>
        prisma.user.update({
          where: { id: adminUserId },
          data: { firstName: 'Anna', lastName: 'Huber' },
        }),
      );
      await book({ reference: 'LS 4711' }).expect(204);

      const refused = await book({ reference: ' ls 4711 ' }).expect(409);
      expect(refused.body).toMatchObject({
        code: 'DELIVERY_NOTE_ALREADY_BOOKED',
        params: { reference: 'ls 4711', quantity: '10', bookedBy: 'Anna Huber' },
      });
      expect(Date.parse(refused.body.params.bookedAt)).not.toBeNaN();
      expect(await receipts()).toBe(1);

      await book({
        reference: 'LS 4711',
        confirmDuplicateDeliveryNote: true,
      }).expect(204);
      expect(await receipts()).toBe(2);
    });

    it('WHEN two people book the number at the same time THEN one of them is asked', async () => {
      const answers = await Promise.all([
        book({ reference: 'LS 4712' }, 'aut3133-person-a'),
        book({ reference: 'LS 4712' }, 'aut3133-person-b'),
      ]);

      expect(answers.map((a) => a.status).sort()).toEqual([204, 409]);
      expect(await receipts()).toBe(1);
    });

    it('WHEN the earlier receipt was reversed THEN nothing is asked', async () => {
      await book({ reference: 'LS 4713' }).expect(204);
      const receipt = await createTenantAwarePrisma(
        prisma,
        tenantId,
      ).inventoryTransaction.findFirstOrThrow({
        where: { tenant_id: tenantId, reference_id: 'LS 4713' },
        select: { id: true },
      });
      await request(app.getHttpServer())
        .post(`/api/inventory/transactions/${receipt.id}/reverse`)
        .set('Authorization', `Bearer ${authTokenAdmin}`)
        .expect(201);

      await book({ reference: 'LS 4713' }).expect(204);
    });

    it('WHEN there is no number or the number differs THEN nothing is asked', async () => {
      await book({}).expect(204);
      await book({}).expect(204);
      await book({ reference: 'LS_1' }).expect(204);
      await book({ reference: 'LSX1' }).expect(204);

      expect(await receipts()).toBe(4);
    });
  });

  describe('who booked (AUT-2558)', () => {
    const setUserNames = (firstName: string | null, lastName: string | null) =>
      runWithTenantContext(tenantId, () =>
        prisma.user.update({
          where: { id: adminUserId },
          data: { firstName, lastName },
        }),
      );
    const receiveThree = () =>
      request(app.getHttpServer())
        .post(`/api/inventory/${catalogItemId}/receive`)
        .set('Authorization', `Bearer ${authTokenAdmin}`)
        .send({ locationId: binLocationId, quantity: 3 })
        .expect(204);

    it('WHEN a user with a name books THEN created_by_name is the display name and no @ appears', async () => {
      await setUserNames('Anna', 'Huber');
      await receiveThree();

      const history = await readLedger();

      expect(history.body.data[0].created_by_name).toBe('Anna Huber');
      expect(JSON.stringify(history.body)).not.toContain('@');
    });

    it('WHEN the user has no name THEN created_by_name is null and the e-mail never appears', async () => {
      await setUserNames(null, null);
      await receiveThree();

      const history = await readLedger();

      expect(history.body.data[0].created_by_name).toBeNull();
      expect(JSON.stringify(history.body)).not.toContain('@');
    });
  });

  it.each([
    ['receive', 99_999_999, { quantity: 99_999_999 }],
    ['receive', 100_000.001, { quantity: 100_000.001 }],
    [
      'adjust',
      99_999_999,
      { quantity: 99_999_999, reason: StockAdjustmentReason.FOUND },
    ],
    [
      'adjust',
      -99_999_999,
      { quantity: -99_999_999, reason: StockAdjustmentReason.SHRINKAGE },
    ],
    [
      'adjust',
      99_999_999,
      {
        countedQuantity: 99_999_999,
        expectedQuantity: 0,
        reason: StockAdjustmentReason.INVENTORY_COUNT,
      },
    ],
  ])(
    'answers %s with quantity %s with 400 STOCK_QUANTITY_TOO_LARGE, not 500',
    async (route, _quantity, body) => {
      await request(app.getHttpServer())
        .post(`/api/inventory/${catalogItemId}/${route}`)
        .set('Authorization', `Bearer ${authTokenAdmin}`)
        .send({ locationId: binLocationId, ...body })
        .expect(400)
        .expect((res) => {
          expect(res.body).toMatchObject({
            code: 'STOCK_QUANTITY_TOO_LARGE',
            max: '100000',
          });
        });
    },
  );

  describe('AUT-3127 reversal of a manual receipt', () => {
    const receive = (body: Record<string, unknown>) =>
      request(app.getHttpServer())
        .post(`/api/inventory/${catalogItemId}/receive`)
        .set('Authorization', `Bearer ${authTokenAdmin}`)
        .send({ locationId: binLocationId, ...body })
        .expect(204);

    const newestRow = async () =>
      (await readLedger()).body.data[0] as { id: string };

    const reverse = (id: string, status: number) =>
      request(app.getHttpServer())
        .post(`/api/inventory/transactions/${id}/reverse`)
        .set('Authorization', `Bearer ${authTokenAdmin}`)
        .expect(status);

    const pool = async () => {
      const row = await createTenantAwarePrisma(
        prisma,
        tenantId,
      ).inventoryValuation.findFirstOrThrow({
        where: { tenant_id: tenantId, catalog_item_id: catalogItemId },
      });
      return {
        quantity: Number(row.valued_quantity),
        average:
          row.average_unit_cost === null
            ? null
            : Number(row.average_unit_cost),
      };
    };

    it('WHEN a typo receipt is reversed THEN quantity and average are as before, once only', async () => {
      await receive({ quantity: 1, unitCost: 10 });
      await receive({ quantity: 1, unitCost: 100_000, reference: 'LS-1' });
      expect(await pool()).toEqual({ quantity: 2, average: 50_005 });
      const typo = await newestRow();

      const res = await reverse(typo.id, 201);

      expect(res.body).toMatchObject({
        type: 'PURCHASE_RECEIPT',
        quantity: '-1',
        cost_basis: '100000',
        reference_id: 'manual-receipt-reversal',
        reversal_of_transaction_id: typo.id,
      });
      expect(await pool()).toEqual({ quantity: 1, average: 10 });
      await reverse(typo.id, 409);
      const history = await readLedger();
      expect(history.body.data[0].reference.kind).toBe('MANUAL_REVERSAL');
      expect(history.body.data[0].balance_after).toBe('1');
    });

    it('WHEN the only receipt is reversed THEN its price is not offered as the next value', async () => {
      await receive({ quantity: 1, unitCost: 100_000 });
      await reverse((await newestRow()).id, 201);

      expect(await pool()).toEqual({ quantity: 0, average: null });
      const preview = await request(app.getHttpServer())
        .get(`/api/inventory/${catalogItemId}/adjustment-valuation`)
        .query({ locationId: binLocationId })
        .set('Authorization', `Bearer ${authTokenAdmin}`)
        .expect(200);
      // The catalog cost price, not the reversed 100000.
      expect(preview.body.unitCost).toBe('4.5');
    });

    it('WHEN the received quantity was used THEN 409 STOCK_RECEIPT_REVERSAL_CONSUMED', async () => {
      await receive({ quantity: 2, unitCost: 10 });
      const receipt = await newestRow();
      await adjustStock({
        quantity: -1,
        reason: StockAdjustmentReason.SHRINKAGE,
      });

      const res = await reverse(receipt.id, 409);

      expect(res.body.code).toBe('STOCK_RECEIPT_REVERSAL_CONSUMED');
      expect((await pool()).quantity).toBe(1);
    });

    it('WHEN part of the typo value already left the pool THEN 409 STOCK_RECEIPT_REVERSAL_CONSUMED', async () => {
      await receive({ quantity: 1, unitCost: 10 });
      await receive({ quantity: 1, unitCost: 100_000 });
      const typo = await newestRow();
      await adjustStock({
        quantity: -1,
        reason: StockAdjustmentReason.SHRINKAGE,
      });

      const res = await reverse(typo.id, 409);

      expect(res.body.code).toBe('STOCK_RECEIPT_REVERSAL_CONSUMED');
    });

    it('WHEN the received quantity is reserved THEN 409 STOCK_RECEIPT_REVERSAL_RESERVED', async () => {
      await receive({ quantity: 1, unitCost: 10 });
      const receipt = await newestRow();
      await createTenantAwarePrisma(prisma, tenantId).inventoryStock.updateMany({
        where: { catalog_item_id: catalogItemId, location_id: binLocationId },
        data: { quantity_reserved: 1 },
      });

      const res = await reverse(receipt.id, 409);

      expect(res.body.code).toBe('STOCK_RECEIPT_REVERSAL_RESERVED');
    });

    it('WHEN the receipt belongs to a purchase order THEN 400 naming the order', async () => {
      const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
      const vendor = await tenantPrisma.vendor.create({
        data: { tenant_id: tenantId, name: 'Demo supplier' },
      });
      await tenantPrisma.purchaseOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          vendor_id: vendor.id,
          order_number: 'PO-AUT3127',
        },
      });
      await receive({ quantity: 1, unitCost: 10, reference: 'PO-AUT3127' });

      const res = await reverse((await newestRow()).id, 400);

      expect(res.body).toMatchObject({
        code: 'STOCK_RECEIPT_REVERSAL_PURCHASE_ORDER',
        orderNumber: 'PO-AUT3127',
      });
    });

    it('WHEN the role lacks stock.adjust THEN 403, and another tenant gets 404', async () => {
      await receive({ quantity: 1, unitCost: 10 });
      const receipt = await newestRow();

      const spy = jest
        .spyOn(app.get(PermissionResolver), 'resolve')
        .mockResolvedValue({ role: 'ADMIN', permissions: new Set() });
      await reverse(receipt.id, 403);
      spy.mockRestore();

      const other = await createTestTenant(prisma, 'inventory-mutations-other');
      try {
        await request(app.getHttpServer())
          .post(`/api/inventory/transactions/${receipt.id}/reverse`)
          .set(
            'Authorization',
            `Bearer ${createTestAuthToken(app.get(AuthService), other)}`,
          )
          .expect(404);
      } finally {
        await cleanupTestTenantGraph(prisma, other.tenantId);
      }
    });
  });

  describe('AUT-2419 stock near the column limit', () => {
    const FULL_BIN = 9_950_000;
    const receive = (quantity: number) =>
      request(app.getHttpServer())
        .post(`/api/inventory/${catalogItemId}/receive`)
        .set('Authorization', `Bearer ${authTokenAdmin}`)
        .send({ locationId: binLocationId, quantity });
    const onHand = async () =>
      Number(
        (
          await createTenantAwarePrisma(
            prisma,
            tenantId,
          ).inventoryStock.findFirstOrThrow({
            where: {
              catalog_item_id: catalogItemId,
              location_id: binLocationId,
            },
          })
        ).quantity_on_hand,
      );

    beforeEach(async () => {
      await receive(1).expect(204);
      await createTenantAwarePrisma(prisma, tenantId).inventoryStock.updateMany(
        {
          where: { catalog_item_id: catalogItemId, location_id: binLocationId },
          data: { quantity_on_hand: FULL_BIN },
        },
      );
    });

    it.each([
      ['receive', { quantity: 100_000 }],
      ['adjust', { quantity: 100_000, reason: StockAdjustmentReason.FOUND }],
    ])(
      'answers %s that would exceed the bin limit with 400 STOCK_QUANTITY_LIMIT_EXCEEDED, not 500',
      async (route, body) => {
        await request(app.getHttpServer())
          .post(`/api/inventory/${catalogItemId}/${route}`)
          .set('Authorization', `Bearer ${authTokenAdmin}`)
          .send({ locationId: binLocationId, ...body })
          .expect(400)
          .expect((res) => {
            expect(res.body).toMatchObject({
              code: 'STOCK_QUANTITY_LIMIT_EXCEEDED',
              max: '9999999.999',
            });
          });
        expect(await onHand()).toBe(FULL_BIN);
      },
    );

    it('still books a quantity that stays within the limit', async () => {
      await receive(49_999).expect(204);
      expect(await onHand()).toBe(FULL_BIN + 49_999);
    });
  });

  describe('AUT-1454 ledger paging', () => {
    const LEDGER_SIZE = 25;
    const referenceOf = (n: number) => `REF-${String(n).padStart(2, '0')}`;

    /** 25 bookings; every three of them share one createdAt so the seq tie-break is exercised. */
    async function seedLedger(itemId: string) {
      const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
      const base = Date.UTC(2026, 0, 1, 10, 0, 0);
      for (let n = 1; n <= LEDGER_SIZE; n += 1) {
        await tenantPrisma.inventoryTransaction.create({
          data: {
            tenant_id: tenantId,
            site_id: siteId,
            item_id: itemId,
            location_id: binLocationId,
            quantity: 1,
            type: TransactionType.PURCHASE_RECEIPT,
            reference_id: referenceOf(n),
            createdAt: new Date(base + Math.floor((n - 1) / 3) * 1000),
          },
        });
      }
    }

    const expectedNewestFirst = Array.from({ length: LEDGER_SIZE }, (_, i) =>
      referenceOf(LEDGER_SIZE - i),
    );
    const referencesOf = (body: { data: { reference_id: string }[] }) =>
      body.data.map((tx) => tx.reference_id);

    it('pages 25 bookings (with equal timestamps) as 20 + 5, each exactly once and newest first', async () => {
      await seedLedger(catalogItemId);

      const first = await readLedger();
      expect(first.body.data).toHaveLength(20);
      expect(first.body.meta).toMatchObject({ hasNextPage: true, limit: 20 });
      expect(first.body.meta.nextCursor).toEqual(expect.any(String));

      const second = await readLedger({ cursor: first.body.meta.nextCursor });
      expect(second.body.data).toHaveLength(5);
      expect(second.body.meta).toEqual({
        hasNextPage: false,
        nextCursor: null,
        limit: 20,
      });

      expect([
        ...referencesOf(first.body),
        ...referencesOf(second.body),
      ]).toEqual(expectedNewestFirst);
    });

    it('honours limit and walks a page size that splits a timestamp group', async () => {
      await seedLedger(catalogItemId);
      const collected: string[] = [];
      let cursor: string | undefined;
      let pages = 0;
      do {
        const page = await readLedger({
          limit: '4',
          ...(cursor ? { cursor } : {}),
        });
        collected.push(...referencesOf(page.body));
        cursor = page.body.meta.nextCursor ?? undefined;
        pages += 1;
      } while (cursor);
      expect(pages).toBe(7);
      expect(collected).toEqual(expectedNewestFirst);
    });

    it('rejects an invalid limit and a cursor that was not issued for this item', async () => {
      await seedLedger(catalogItemId);
      await readLedger({ limit: '0' }, 400);
      await readLedger({ limit: '101' }, 400);
      const garbage = await readLedger({ cursor: 'garbage' }, 400);
      expect(garbage.body.code).toBe('LIST_CURSOR_INVALID');

      const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
      const other = await tenantPrisma.catalogItem.create({
        data: {
          tenant_id: tenantId,
          sku: 'DEMO-PART-002',
          name: 'Other part',
          cost_price: 1,
          retail_price: 2,
          unit: 'pcs',
        },
      });
      await seedLedger(other.id);
      const otherFirst = await request(app.getHttpServer())
        .get(`/api/inventory/${other.id}/history`)
        .query({ limit: '5' })
        .set('Authorization', `Bearer ${authTokenAdmin}`)
        .expect(200);
      const reused = await readLedger(
        { cursor: otherFirst.body.meta.nextCursor },
        400,
      );
      expect(reused.body.code).toBe('LIST_CURSOR_INVALID');
    });

    it('never returns bookings of another item or another tenant', async () => {
      await seedLedger(catalogItemId);
      const foreign = await createTestTenant(
        prisma,
        'inventory-history-foreign',
      );
      try {
        const foreignToken = createTestAuthToken(app.get(AuthService), foreign);
        const response = await request(app.getHttpServer())
          .get(`/api/inventory/${catalogItemId}/history`)
          .set('Authorization', `Bearer ${foreignToken}`);
        expect(response.status).toBe(200);
        expect(response.body.data).toEqual([]);
        expect(response.body.meta.hasNextPage).toBe(false);
      } finally {
        await cleanupTestTenantGraph(prisma, foreign.tenantId);
      }
    });

    it.each<{ role: TenantMemberRole; status: number }>([
      { role: 'OWNER', status: 200 },
      { role: 'ADMIN', status: 200 },
      { role: 'SALES', status: 200 },
      { role: 'ACCOUNTING', status: 403 },
      { role: 'TECH', status: 403 },
    ])(
      'answers GET /inventory/:id/history with $status for role $role',
      async ({ role, status }) => {
        await runWithTenantContext(tenantId, async () => {
          await prisma.tenantMember.updateMany({
            where: { tenant_id: tenantId },
            data: { role },
          });
        });
        const token = createTestAuthToken(
          app.get(AuthService),
          { ...testTenant, role },
          { role },
        );

        await request(app.getHttpServer())
          .get(`/api/inventory/${catalogItemId}/history`)
          .set('Authorization', `Bearer ${token}`)
          .expect(status);
      },
    );
  });

  it('rejects adjustments that would drive stock negative', async () => {
    await request(app.getHttpServer())
      .post(`/api/inventory/${catalogItemId}/adjust`)
      .set('Authorization', `Bearer ${authTokenAdmin}`)
      .send({
        locationId: binLocationId,
        quantity: -5,
        reason: StockAdjustmentReason.INVENTORY_COUNT,
      })
      .expect(400)
      .expect((res) => {
        expect(res.body).toMatchObject({
          code: 'STOCK_ADJUST_INSUFFICIENT_ON_HAND',
          locationName: 'Demo bin A1',
          available: '0',
        });
        expect(JSON.stringify(res.body)).not.toMatch(
          /[0-9a-f]{8}-[0-9a-f]{4}-/,
        );
      });
  });

  it('answers 409 with the current stock when the counted base is stale', async () => {
    await request(app.getHttpServer())
      .post(`/api/inventory/${catalogItemId}/adjust`)
      .set('Authorization', `Bearer ${authTokenAdmin}`)
      .send({
        locationId: binLocationId,
        countedQuantity: 6,
        expectedQuantity: 999,
        reason: StockAdjustmentReason.INVENTORY_COUNT,
      })
      .expect(409)
      .expect((res) => {
        expect(res.body).toMatchObject({
          code: 'STOCK_ADJUST_COUNT_CONFLICT',
          locationName: 'Demo bin A1',
        });
      });
  });

  it('books a counted quantity as the difference to the bin stock and reports it in the valuation', async () => {
    await request(app.getHttpServer())
      .post(`/api/inventory/${catalogItemId}/adjust`)
      .set('Authorization', `Bearer ${authTokenAdmin}`)
      .send({
        locationId: binLocationId,
        countedQuantity: 4,
        expectedQuantity: 0,
        reason: StockAdjustmentReason.INVENTORY_COUNT,
        unitCost: 4.5,
        overrideReason: 'count',
      })
      .expect(204);

    const res = await request(app.getHttpServer())
      .get(`/api/inventory/${catalogItemId}/adjustment-valuation`)
      .query({ locationId: binLocationId })
      .set('Authorization', `Bearer ${authTokenAdmin}`)
      .expect(200);
    expect(res.body.quantityOnHand).toBe('4');
  });

  // AUT-1469: count-mode correction and the bin-stock read stay behind stock.adjust.
  it.each<{ role: TenantMemberRole; status: number }>([
    { role: 'TECH', status: 403 },
    { role: 'SALES', status: 403 },
    { role: 'ADMIN', status: 204 },
    { role: 'OWNER', status: 204 },
  ])(
    'answers count-mode POST /inventory/:id/adjust with $status for role $role',
    async ({ role, status }) => {
      await runWithTenantContext(tenantId, async () => {
        await prisma.tenantMember.updateMany({
          where: { tenant_id: tenantId },
          data: { role },
        });
      });
      const token = createTestAuthToken(
        app.get(AuthService),
        { ...testTenant, role },
        { role },
      );

      await request(app.getHttpServer())
        .post(`/api/inventory/${catalogItemId}/adjust`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          locationId: binLocationId,
          countedQuantity: 4,
          expectedQuantity: 0,
          reason: StockAdjustmentReason.INVENTORY_COUNT,
          unitCost: 4.5,
          overrideReason: 'count',
        })
        .expect(status);

      const stock = await createTenantAwarePrisma(
        prisma,
        tenantId,
      ).inventoryStock.findFirst({
        where: { catalog_item_id: catalogItemId, location_id: binLocationId },
      });
      expect(Number(stock?.quantity_on_hand ?? 0)).toBe(status === 204 ? 4 : 0);
    },
  );

  it.each<{ role: TenantMemberRole; status: number }>([
    { role: 'TECH', status: 403 },
    { role: 'SALES', status: 403 },
    { role: 'ADMIN', status: 200 },
    { role: 'OWNER', status: 200 },
  ])(
    'answers GET /inventory/:id/adjustment-valuation with $status for role $role',
    async ({ role, status }) => {
      await runWithTenantContext(tenantId, async () => {
        await prisma.tenantMember.updateMany({
          where: { tenant_id: tenantId },
          data: { role },
        });
      });
      const token = createTestAuthToken(
        app.get(AuthService),
        { ...testTenant, role },
        { role },
      );

      const res = await request(app.getHttpServer())
        .get(`/api/inventory/${catalogItemId}/adjustment-valuation`)
        .query({ locationId: binLocationId })
        .set('Authorization', `Bearer ${token}`)
        .expect(status);

      if (status === 200) expect(res.body.quantityOnHand).toBe('0');
      else expect(res.body).not.toHaveProperty('quantityOnHand');
    },
  );

  // AUT-886: the bulk price change on the parts list sends one PATCH per selected part and relies on this per-record 403.
  it.each<{ role: TenantMemberRole; status: number }>([
    { role: 'TECH', status: 403 },
    { role: 'SALES', status: 403 },
    { role: 'ADMIN', status: 200 },
    { role: 'OWNER', status: 200 },
  ])(
    'answers PATCH /inventory/:id with $status for role $role',
    async ({ role, status }) => {
      await runWithTenantContext(tenantId, async () => {
        await prisma.tenantMember.updateMany({
          where: { tenant_id: tenantId },
          data: { role },
        });
      });
      const token = createTestAuthToken(
        app.get(AuthService),
        { ...testTenant, role },
        { role },
      );

      const response = await request(app.getHttpServer())
        .patch(`/api/inventory/${catalogItemId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          sku: 'DEMO-PART-001',
          name: 'Demo filter',
          cost_price: 4.5,
          retail_price: 10.99,
        })
        .expect(status);

      if (status === 200)
        expect(Number(response.body.retail_price)).toBe(10.99);
      const stored = await createTenantAwarePrisma(
        prisma,
        tenantId,
      ).catalogItem.findFirst({ where: { id: catalogItemId } });
      expect(Number(stored?.retail_price)).toBe(status === 200 ? 10.99 : 9.99);
    },
  );

  // AUT-1474: Verkauf (SALES) neither creates items nor looks up part numbers for creation.
  describe('plain create and sku-lookup role matrix (AUT-1474)', () => {
    const SKU = 'AUT1474-PLAIN-0001';
    const tokenFor = async (role: TenantMemberRole) => {
      await runWithTenantContext(tenantId, async () => {
        await prisma.tenantMember.updateMany({
          where: { tenant_id: tenantId },
          data: { role },
        });
      });
      return createTestAuthToken(
        app.get(AuthService),
        { ...testTenant, role },
        { role },
      );
    };

    it.each<{ role: TenantMemberRole; status: number }>([
      { role: 'TECH', status: 403 },
      { role: 'SALES', status: 403 },
      { role: 'ADMIN', status: 201 },
      { role: 'OWNER', status: 201 },
    ])(
      'answers $status for POST /inventory without initial_stock for role $role',
      async ({ role, status }) => {
        const token = await tokenFor(role);

        await request(app.getHttpServer())
          .post('/api/inventory')
          .set('Authorization', `Bearer ${token}`)
          .send({
            sku: SKU,
            name: 'Tresenartikel',
            cost_price: 1,
            retail_price: 2,
          })
          .expect(status);

        const stored = await createTenantAwarePrisma(
          prisma,
          tenantId,
        ).catalogItem.findMany({ where: { sku: SKU } });
        expect(stored).toHaveLength(status === 201 ? 1 : 0);
      },
    );

    it.each<{ role: TenantMemberRole; status: number }>([
      { role: 'TECH', status: 403 },
      { role: 'SALES', status: 403 },
      { role: 'ADMIN', status: 200 },
      { role: 'OWNER', status: 200 },
    ])(
      'answers $status for GET /inventory/sku-lookup/:sku for role $role',
      async ({ role, status }) => {
        const token = await tokenFor(role);

        await request(app.getHttpServer())
          .get('/api/inventory/sku-lookup/AUT1474-LOOKUP')
          .set('Authorization', `Bearer ${token}`)
          .expect(status);
      },
    );
  });

  describe('POST /inventory with a similar part number (AUT-3130)', () => {
    const create = (token: string, extra: Record<string, unknown>) =>
      request(app.getHttpServer())
        .post('/api/inventory')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Motoröl', cost_price: 1, retail_price: 2, ...extra });

    it('refuses the same number without separators until confirmed and lists it on sku-lookup', async () => {
      await runWithTenantContext(tenantId, async () => {
        await prisma.tenantMember.updateMany({
          where: { tenant_id: tenantId },
          data: { role: 'ADMIN' },
        });
      });
      const token = createTestAuthToken(
        app.get(AuthService),
        { ...testTenant, role: 'ADMIN' },
        { role: 'ADMIN' },
      );
      await create(token, { sku: 'AU-OEL-5W30', unit: 'l' }).expect(201);

      const refused = await create(token, { sku: 'au oel 5w30' }).expect(409);
      expect(refused.body).toMatchObject({
        code: 'INVENTORY_ITEM_SKU_SIMILAR',
        sku: 'AU-OEL-5W30',
      });

      const lookup = await request(app.getHttpServer())
        .get('/api/inventory/sku-lookup/AUOEL5W30')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(lookup.body).toMatchObject({
        exists: false,
        similar: [{ sku: 'AU-OEL-5W30', unit: 'l', quantityAvailable: 0 }],
      });

      await create(token, {
        sku: 'AUOEL5W30',
        confirm_similar_sku: true,
      }).expect(201);
    });
  });

  // AUT-1464: "+ Artikel" books opening stock with the create; the role gate and the all-or-nothing rule are HTTP-level.
  describe('POST /inventory with initial_stock (AUT-1464)', () => {
    const SKU = 'UIA-INV-0001';
    const body = (locationId: string) => ({
      sku: SKU,
      name: 'Bremsscheibe vorne',
      cost_price: 42,
      retail_price: 89,
      initial_stock: { locationId, quantity: 2 },
    });
    const storedItems = () =>
      createTenantAwarePrisma(prisma, tenantId).catalogItem.findMany({
        where: { sku: SKU },
      });
    const ledgerRows = (itemId: string) =>
      createTenantAwarePrisma(prisma, tenantId).inventoryTransaction.findMany({
        where: { item_id: itemId },
      });

    it.each<{ role: TenantMemberRole; status: number }>([
      { role: 'TECH', status: 403 },
      { role: 'SALES', status: 403 },
      { role: 'ADMIN', status: 201 },
      { role: 'OWNER', status: 201 },
    ])('answers $status for role $role', async ({ role, status }) => {
      await runWithTenantContext(tenantId, async () => {
        await prisma.tenantMember.updateMany({
          where: { tenant_id: tenantId },
          data: { role },
        });
      });
      const token = createTestAuthToken(
        app.get(AuthService),
        { ...testTenant, role },
        { role },
      );

      await request(app.getHttpServer())
        .post('/api/inventory')
        .set('Authorization', `Bearer ${token}`)
        .send(body(binLocationId))
        .expect(status);

      const items = await storedItems();
      if (status === 403) {
        expect(items).toHaveLength(0);
        const rows = await createTenantAwarePrisma(
          prisma,
          tenantId,
        ).inventoryTransaction.findMany({
          where: { location_id: binLocationId },
        });
        expect(rows).toHaveLength(0);
      } else {
        expect(items).toHaveLength(1);
      }
    });

    it('refuses an opening quantity above the per-booking cap and keeps no item', async () => {
      await request(app.getHttpServer())
        .post('/api/inventory')
        .set('Authorization', `Bearer ${authTokenAdmin}`)
        .send({
          ...body(binLocationId),
          initial_stock: { locationId: binLocationId, quantity: 100_001 },
        })
        .expect(400);

      expect(await storedItems()).toHaveLength(0);
    });

    it('books the opening receipt with the tenant and the bin site in the same request', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/inventory')
        .set('Authorization', `Bearer ${authTokenAdmin}`)
        .send(body(binLocationId))
        .expect(201);

      const rows = await ledgerRows(response.body.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        tenant_id: tenantId,
        site_id: siteId,
        location_id: binLocationId,
        type: TransactionType.PURCHASE_RECEIPT,
        reference_id: 'manual-receipt',
      });
      expect(Number(rows[0]?.quantity)).toBe(2);
    });

    it('keeps no item when the bin belongs to a site the user cannot access', async () => {
      const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
      const mainSite = await tenantPrisma.site.findFirstOrThrow({
        where: { id: siteId },
      });
      const otherSite = await tenantPrisma.site.create({
        data: {
          tenant_id: tenantId,
          legal_entity_id: mainSite.legal_entity_id,
          code: 'OTHER-SITE',
          name: 'Other site',
          is_active: true,
        },
      });
      const foreignBin = await tenantPrisma.storageLocation.create({
        data: {
          tenant_id: tenantId,
          code: 'BIN-OTHER-01',
          name: 'Other bin',
          type: LocationType.bin,
          site_id: otherSite.id,
        },
      });

      await request(app.getHttpServer())
        .post('/api/inventory')
        .set('Authorization', `Bearer ${authTokenAdmin}`)
        .send(body(foreignBin.id))
        .expect(400);

      expect(await storedItems()).toHaveLength(0);
    });

    it('keeps no item when the location cannot hold stock', async () => {
      const warehouse = await createTenantAwarePrisma(
        prisma,
        tenantId,
      ).storageLocation.findFirstOrThrow({
        where: { type: LocationType.warehouse },
      });

      await request(app.getHttpServer())
        .post('/api/inventory')
        .set('Authorization', `Bearer ${authTokenAdmin}`)
        .send(body(warehouse.id))
        .expect(400);

      expect(await storedItems()).toHaveLength(0);
    });
  });

  it('forbids TECH users from receiving stock', async () => {
    await runWithTenantContext(tenantId, async () => {
      await prisma.tenantMember.updateMany({
        where: { tenant_id: tenantId },
        data: { role: 'TECH' },
      });
    });

    const authTokenTech = createTestAuthToken(
      app.get(AuthService),
      { ...testTenant, role: 'TECH' },
      { role: 'TECH' },
    );

    await request(app.getHttpServer())
      .post(`/api/inventory/${catalogItemId}/receive`)
      .set('Authorization', `Bearer ${authTokenTech}`)
      .send({ locationId: binLocationId, quantity: 1 })
      .expect(403);
  });

  describe('AUT-1048 valued stock corrections, immutability and Gegenbuchung', () => {
    it('Scenario 1: auto-values +n and -n adjustments from current InventoryValuation average with 4-decimal unit cost and 2-decimal extended value', async () => {
      const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
      const site = await tenantPrisma.site.findFirstOrThrow({
        where: { id: siteId, tenant_id: tenantId },
      });
      await tenantPrisma.inventoryValuation.create({
        data: {
          tenant_id: tenantId,
          legal_entity_id: site.legal_entity_id,
          catalog_item_id: catalogItemId,
          average_unit_cost: 12.3456,
          valued_quantity: 5,
        },
      });

      await adjustStock({ quantity: 3, reason: StockAdjustmentReason.FOUND });

      await adjustStock({
        quantity: -2,
        reason: StockAdjustmentReason.BREAKAGE,
      });

      const history = await readLedger();

      const minusRow = history.body.data.find(
        (tx: { quantity: string }) => tx.quantity === '-2',
      );
      const plusRow = history.body.data.find(
        (tx: { quantity: string }) => tx.quantity === '3',
      );

      expect(plusRow).toMatchObject({
        type: 'ADJUSTMENT',
        cost_basis: '12.3456',
        extended_value: '37.04',
        value_source: 'AVG',
        reason: 'FOUND',
        created_by_user_id: adminUserId,
      });
      expect(minusRow).toMatchObject({
        type: 'ADJUSTMENT',
        cost_basis: '12.3456',
        extended_value: '-24.69',
        value_source: 'AVG',
        reason: 'BREAKAGE',
        created_by_user_id: adminUserId,
      });
    });

    it('Scenario 2: falls back to same-legal-entity PURCHASE_RECEIPT.cost_basis with value_source LAST_EK when no average exists', async () => {
      const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
      const vendor = await tenantPrisma.vendor.create({
        data: {
          tenant_id: tenantId,
          name: 'V1',
          email: 'v1@example.invalid',
          account_number: 'V1-ACC',
        },
      });
      await tenantPrisma.vendorArticle.create({
        data: {
          tenant_id: tenantId,
          vendor_id: vendor.id,
          catalog_item_id: catalogItemId,
          vendor_article_no: 'VA-1',
          last_cost: 9.99,
        },
      });
      await tenantPrisma.inventoryTransaction.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          item_id: catalogItemId,
          location_id: binLocationId,
          quantity: 1,
          type: TransactionType.PURCHASE_RECEIPT,
          cost_basis: 7.25,
        },
      });

      await adjustStock({
        quantity: 2,
        reason: StockAdjustmentReason.INVENTORY_COUNT,
      });

      const history = await readLedger();

      expect(history.body.data[0]).toMatchObject({
        type: 'ADJUSTMENT',
        cost_basis: '7.25',
        value_source: 'LAST_EK',
      });
    });

    it('Scenario 3: falls back to CatalogItem.cost_price with value_source LAST_EK when no average and no same-LE receipt exist', async () => {
      const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
      const vendor = await tenantPrisma.vendor.create({
        data: {
          tenant_id: tenantId,
          name: 'V2',
          email: 'v2@example.invalid',
          account_number: 'V2-ACC',
        },
      });
      await tenantPrisma.vendorArticle.create({
        data: {
          tenant_id: tenantId,
          vendor_id: vendor.id,
          catalog_item_id: catalogItemId,
          vendor_article_no: 'VA-2',
          last_cost: 9.99,
        },
      });

      await adjustStock({ quantity: 1, reason: StockAdjustmentReason.FOUND });

      const history = await readLedger();

      expect(history.body.data[0]).toMatchObject({
        type: 'ADJUSTMENT',
        cost_basis: '4.5',
        value_source: 'LAST_EK',
      });
    });

    it('Scenario 4: falls back to newest VendorArticle.last_cost with value_source LAST_EK when no average, receipt, or cost_price exist', async () => {
      const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
      await tenantPrisma.catalogItem.update({
        where: { id: catalogItemId, tenant_id: tenantId },
        data: { cost_price: null },
      });
      const vendor = await tenantPrisma.vendor.create({
        data: {
          tenant_id: tenantId,
          name: 'V3',
          email: 'v3@example.invalid',
          account_number: 'V3-ACC',
        },
      });
      await tenantPrisma.vendorArticle.create({
        data: {
          tenant_id: tenantId,
          vendor_id: vendor.id,
          catalog_item_id: catalogItemId,
          vendor_article_no: 'VA-3',
          last_cost: 6.75,
        },
      });

      await adjustStock({ quantity: 1, reason: StockAdjustmentReason.FOUND });

      const history = await readLedger();

      expect(history.body.data[0]).toMatchObject({
        type: 'ADJUSTMENT',
        cost_basis: '6.75',
        value_source: 'LAST_EK',
      });
    });

    it('Scenario 5 & Anti-criterion 1: returns 400 when no fallback exists and value is omitted, and rejects free-text reason', async () => {
      const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
      await tenantPrisma.catalogItem.update({
        where: { id: catalogItemId, tenant_id: tenantId },
        data: { cost_price: null },
      });

      await adjustStock(
        { quantity: 1, reason: StockAdjustmentReason.INVENTORY_COUNT },
        400,
      );

      await adjustStock({ quantity: 1, reason: 'Free text reason' }, 400);

      const count = await tenantPrisma.inventoryTransaction.count({
        where: { tenant_id: tenantId, item_id: catalogItemId },
      });
      expect(count).toBe(0);
    });

    it('Scenario 6: stores MANUAL value_source when no fallback exists and user supplies unitCost + overrideReason with permission', async () => {
      const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
      await tenantPrisma.catalogItem.update({
        where: { id: catalogItemId, tenant_id: tenantId },
        data: { cost_price: null },
      });

      await adjustStock({
        quantity: 2,
        reason: StockAdjustmentReason.FOUND,
        unitCost: 11.25,
        overrideReason: 'Initial inventory valuation',
      });

      const history = await readLedger();

      expect(history.body.data[0]).toMatchObject({
        type: 'ADJUSTMENT',
        cost_basis: '11.25',
        extended_value: '22.5',
        value_source: 'MANUAL',
        override_reason: 'Initial inventory valuation',
      });
    });

    it('Scenario 7 & Anti-criterion 3: role with stock.adjust but without stock.adjust.override_value gets 403 on manual override, 204 on automatic adjustment', async () => {
      const resolver = app.get(PermissionResolver);
      const spy = jest.spyOn(resolver, 'resolve').mockResolvedValue({
        role: 'ADMIN',
        permissions: new Set(['stock.adjust']),
      });

      try {
        await adjustStock(
          {
            quantity: 1,
            reason: StockAdjustmentReason.INVENTORY_COUNT,
            unitCost: 99.0,
            overrideReason: 'Unauthorized override',
          },
          403,
        );

        await adjustStock({
          quantity: 1,
          reason: StockAdjustmentReason.INVENTORY_COUNT,
        });
      } finally {
        spy.mockRestore();
      }
    });

    it('Scenario 8: returns 400 when overriding automatic value without overrideReason', async () => {
      await adjustStock(
        {
          quantity: 1,
          reason: StockAdjustmentReason.INVENTORY_COUNT,
          unitCost: 9.99,
        },
        400,
      );

      const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
      const count = await tenantPrisma.inventoryTransaction.count({
        where: { tenant_id: tenantId, item_id: catalogItemId },
      });
      expect(count).toBe(0);
    });

    it('Scenario 9: requires note when reason is OTHER, optional for other reasons', async () => {
      await adjustStock(
        { quantity: 1, reason: StockAdjustmentReason.OTHER, note: '   ' },
        400,
      );

      await adjustStock({
        quantity: 1,
        reason: StockAdjustmentReason.SHRINKAGE,
      });
    });

    it('Scenario 10, 11 & Anti-criterion 4: reverses an adjustment once via Gegenbuchung, restoring stock and valuation without mutating original', async () => {
      const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
      const site = await tenantPrisma.site.findFirstOrThrow({
        where: { id: siteId, tenant_id: tenantId },
      });
      await request(app.getHttpServer())
        .post(`/api/inventory/${catalogItemId}/receive`)
        .set('Authorization', `Bearer ${authTokenAdmin}`)
        .send({ locationId: binLocationId, quantity: 4 })
        .expect(204);

      await adjustStock({
        quantity: 2,
        reason: StockAdjustmentReason.FOUND,
        note: 'Found on shelf B',
      });

      const historyBefore = await readLedger();
      const originalTx = historyBefore.body.data.find(
        (tx: { type: string }) => tx.type === 'ADJUSTMENT',
      );

      const reverseRes = await request(app.getHttpServer())
        .post(`/api/inventory/transactions/${originalTx.id}/reverse`)
        .set('Authorization', `Bearer ${authTokenAdmin}`)
        .expect(201);

      expect(reverseRes.body).toMatchObject({
        type: 'ADJUSTMENT',
        quantity: '-2',
        cost_basis: originalTx.cost_basis,
        extended_value: '-9',
        reversal_of_transaction_id: originalTx.id,
        created_by_user_id: adminUserId,
      });

      // Scenario 11: second reversal rejected with 409
      await request(app.getHttpServer())
        .post(`/api/inventory/transactions/${originalTx.id}/reverse`)
        .set('Authorization', `Bearer ${authTokenAdmin}`)
        .expect(409);

      // Stock and valuation returned to pre-correction state (4 units @ 4.5)
      const stock = await tenantPrisma.inventoryStock.findFirstOrThrow({
        where: {
          tenant_id: tenantId,
          catalog_item_id: catalogItemId,
          location_id: binLocationId,
        },
      });
      expect(Number(stock.quantity_on_hand)).toBe(4);

      const valuation = await tenantPrisma.inventoryValuation.findFirstOrThrow({
        where: {
          tenant_id: tenantId,
          legal_entity_id: site.legal_entity_id,
          catalog_item_id: catalogItemId,
        },
      });
      expect(Number(valuation.valued_quantity)).toBe(4);
      expect(Number(valuation.average_unit_cost)).toBe(4.5);

      // Anti-criterion 4: original row unchanged
      const originalAfter =
        await tenantPrisma.inventoryTransaction.findFirstOrThrow({
          where: { id: originalTx.id, tenant_id: tenantId },
        });
      expect(Number(originalAfter.quantity)).toBe(2);
      expect(Number(originalAfter.cost_basis)).toBe(4.5);
      expect(originalAfter.reason).toBe('FOUND');
      expect(originalAfter.note).toBe('Found on shelf B');
      expect(originalAfter.value_source).toBe('AVG');
      expect(originalAfter.created_by_user_id).toBe(adminUserId);

      // Reversing an override whose unit cost differs from the prior average
      // also restores both average_unit_cost and valued_quantity (4 @ 4.5 -> +2 @ 10.5 -> 6 @ 6.5 -> reverse -> 4 @ 4.5).
      await adjustStock({
        quantity: 2,
        reason: StockAdjustmentReason.INVENTORY_COUNT,
        unitCost: 10.5,
        overrideReason: 'Special batch cost',
      });

      const valuationAfterOverride =
        await tenantPrisma.inventoryValuation.findFirstOrThrow({
          where: {
            tenant_id: tenantId,
            legal_entity_id: site.legal_entity_id,
            catalog_item_id: catalogItemId,
          },
        });
      expect(Number(valuationAfterOverride.valued_quantity)).toBe(6);
      expect(Number(valuationAfterOverride.average_unit_cost)).toBe(6.5);

      const historyWithOverride = await readLedger();
      const overrideTx = historyWithOverride.body.data.find(
        (tx: { type: string; value_source: string | null }) =>
          tx.type === 'ADJUSTMENT' && tx.value_source === 'MANUAL',
      );

      await request(app.getHttpServer())
        .post(`/api/inventory/transactions/${overrideTx.id}/reverse`)
        .set('Authorization', `Bearer ${authTokenAdmin}`)
        .expect(201);

      const valuationAfterOverrideReversal =
        await tenantPrisma.inventoryValuation.findFirstOrThrow({
          where: {
            tenant_id: tenantId,
            legal_entity_id: site.legal_entity_id,
            catalog_item_id: catalogItemId,
          },
        });
      expect(Number(valuationAfterOverrideReversal.valued_quantity)).toBe(4);
      expect(Number(valuationAfterOverrideReversal.average_unit_cost)).toBe(
        4.5,
      );
    });

    it('Scenario 13 & Anti-criteria 2, 5: DB trigger rejects direct UPDATE/DELETE while clean-db purge flag allows cleanup', async () => {
      await adjustStock({ quantity: 1, reason: StockAdjustmentReason.FOUND });

      const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
      const txRow = await tenantPrisma.inventoryTransaction.findFirstOrThrow({
        where: { tenant_id: tenantId, item_id: catalogItemId },
      });

      // No PATCH/DELETE routes exist
      await request(app.getHttpServer())
        .patch(`/api/inventory/transactions/${txRow.id}`)
        .set('Authorization', `Bearer ${authTokenAdmin}`)
        .send({ quantity: 99 })
        .expect(404);
      await request(app.getHttpServer())
        .delete(`/api/inventory/transactions/${txRow.id}`)
        .set('Authorization', `Bearer ${authTokenAdmin}`)
        .expect(404);

      // Direct UPDATE/DELETE without acp.allow_purge rejected by trigger
      await expect(
        tenantPrisma.inventoryTransaction.update({
          where: { id: txRow.id },
          data: { quantity: 99 },
        }),
      ).rejects.toThrow(/immutable/i);

      await expect(
        tenantPrisma.inventoryTransaction.delete({
          where: { id: txRow.id },
        }),
      ).rejects.toThrow(/immutable/i);
    });
  });
  describe('EAN, OEM numbers and successor (AUT-3132)', () => {
    const EAN = '4006381333931';
    const auth = () => ({ Authorization: `Bearer ${authTokenAdmin}` });
    const create = (body: Record<string, unknown>) =>
      request(app.getHttpServer())
        .post('/api/inventory')
        .set(auth())
        .send({ cost_price: 1, retail_price: 2, name: 'Part', ...body });
    const patch = (id: string, body: Record<string, unknown>) =>
      request(app.getHttpServer())
        .patch(`/api/inventory/${id}`)
        .set(auth())
        .send({
          sku: 'DEMO-PART-001',
          name: 'Demo filter',
          cost_price: 4.5,
          retail_price: 9.99,
          ...body,
        });
    const detail = async (id: string) =>
      (
        await request(app.getHttpServer())
          .get(`/api/inventory/${id}`)
          .set(auth())
          .expect(200)
      ).body as Record<string, unknown>;

    it('stores them on create, finds the article by OE number and shows them in the detail', async () => {
      const created = await create({
        sku: 'NEW-EAN',
        ean: ` ${EAN} `,
        oem_numbers: ['04E 115 561 H'],
        superseded_by_id: catalogItemId,
      }).expect(201);
      const id = (created.body as { id: string }).id;

      await expect(detail(id)).resolves.toMatchObject({
        ean: EAN,
        oem_numbers: ['04E 115 561 H'],
        superseded_by: { id: catalogItemId, sku: 'DEMO-PART-001' },
      });
      const found = await request(app.getHttpServer())
        .get('/api/inventory')
        .query({ search: '04e115561h' })
        .set(auth())
        .expect(200);
      expect((found.body as { data: { id: string }[] }).data[0]?.id).toBe(id);
    });

    it('edits and clears them; an omitted field stays', async () => {
      await patch(catalogItemId, {
        ean: EAN,
        oem_numbers: ['A 1', 'B 2'],
      }).expect(200);
      await patch(catalogItemId, {}).expect(200);
      await expect(detail(catalogItemId)).resolves.toMatchObject({
        ean: EAN,
        oem_numbers: ['A 1', 'B 2'],
      });

      await patch(catalogItemId, { ean: null, oem_numbers: [] }).expect(200);
      await expect(detail(catalogItemId)).resolves.toMatchObject({
        ean: null,
        oem_numbers: [],
      });
    });

    it('refuses a second article with the same EAN in the tenant, not in another one', async () => {
      await patch(catalogItemId, { ean: EAN }).expect(200);
      const refused = await create({ sku: 'DUP-EAN', ean: EAN }).expect(409);
      expect(refused.body).toMatchObject({
        code: 'INVENTORY_ITEM_EAN_EXISTS',
        sku: 'DEMO-PART-001',
        itemId: catalogItemId,
      });

      const other = await createTestTenant(prisma, 'inventory-mutations-other');
      try {
        await request(app.getHttpServer())
          .post('/api/inventory')
          .set({
            Authorization: `Bearer ${createTestAuthToken(app.get(AuthService), other)}`,
          })
          .send({
            sku: 'DUP-EAN',
            name: 'Part',
            cost_price: 1,
            retail_price: 2,
            ean: EAN,
          })
          .expect(201);
        await create({
          sku: 'FOREIGN',
          superseded_by_id: (
            await createTenantAwarePrisma(
              prisma,
              other.tenantId,
            ).catalogItem.findFirstOrThrow({
              where: { tenant_id: other.tenantId },
            })
          ).id,
        })
          .expect(400)
          .expect((response) =>
            expect(response.body).toMatchObject({
              code: 'INVENTORY_ITEM_SUCCESSOR_NOT_FOUND',
            }),
          );
      } finally {
        await cleanupTestTenantGraph(prisma, other.tenantId);
      }
    });

    it('refuses a successor that leads back (A -> B -> A)', async () => {
      const created = await create({
        sku: 'B-PART',
        superseded_by_id: catalogItemId,
      }).expect(201);
      const refused = await patch(catalogItemId, {
        superseded_by_id: (created.body as { id: string }).id,
      }).expect(400);
      expect(refused.body).toMatchObject({
        code: 'INVENTORY_ITEM_SUCCESSOR_CYCLE',
      });
      await expect(detail(catalogItemId)).resolves.toMatchObject({
        superseded_by: null,
      });
    });
  });
});
