import { randomUUID } from 'node:crypto';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  activateTestSite,
  createRoleBearer,
  runInTestSession,
} from './helpers/role-session.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { TenantMemberRole, TransactionType } from '@prisma/client';
import { AuthService } from '../src/auth/auth.service.js';
import { LedgerService } from '../src/inventory/ledger.service.js';
import { StockMoveService } from '../src/inventory/stock-move.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SiteService } from '../src/site/site.service.js';
import { WorkshopPickPartsService } from '../src/workshop/workshop-pick-parts.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Stock move within a site (AUT-1187, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ledger: LedgerService;
  let tenant: TestTenantResult;
  let token: string;
  let siteId: string;
  let siteBId: string;
  let warehouseId: string;
  let warehouse2Id: string;
  let binA: string;
  let binB: string;
  let binC: string;
  let binSiteB: string;
  let itemId: string;
  let customerId: string;

  const tenantPrisma = () => createTenantAwarePrisma(prisma, tenant.tenantId);
  const inSession = <T>(fn: () => T) => runInTestSession(tenant, siteId, fn);
  const move = (body: Record<string, unknown>, bearer = token) =>
    request(app.getHttpServer())
      .post(`/api/inventory/${itemId}/move`)
      .set('Authorization', `Bearer ${bearer}`)
      .send(body);
  const stockOf = async (locationId: string) =>
    tenantPrisma().inventoryStock.findFirst({
      where: { catalog_item_id: itemId, location_id: locationId },
    });
  const onHand = async (locationId: string) =>
    Number((await stockOf(locationId))?.quantity_on_hand ?? 0);

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    prisma = app.get(PrismaService);
    ledger = app.get(LedgerService);
    tenant = await createTestTenant(prisma, 'aut1187');
    token = createTestAuthToken(app.get(AuthService), tenant);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    await activateTestSite(prisma, tenant, siteId);
    const user = await prisma.user.findFirstOrThrow({
      where: { firebaseUid: tenant.firebaseUid },
    });
    const legalEntity = await tenantPrisma().legalEntity.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
    });
    const siteService = app.get(SiteService);
    const siteB = await runWithTenantContext(tenant.tenantId, () =>
      siteService.createSite({
        legalEntityId: legalEntity.id,
        code: 'SITEB',
        name: 'Site B',
      }),
    );
    await runWithTenantContext(tenant.tenantId, () =>
      siteService.addSiteMembership(siteB.id, { userId: user.id }),
    );
    siteBId = siteB.id;

    const location = async (
      code: string,
      type: 'warehouse' | 'bin',
      site: string,
      parentId?: string,
    ) =>
      (
        await tenantPrisma().storageLocation.create({
          data: {
            tenant_id: tenant.tenantId,
            site_id: site,
            code,
            name: code,
            type,
            parent_id: parentId ?? null,
          },
        })
      ).id;
    warehouseId = await location('WH-1', 'warehouse', siteId);
    warehouse2Id = await location('WH-2', 'warehouse', siteId);
    binA = await location('BIN-A', 'bin', siteId, warehouseId);
    binB = await location('BIN-B', 'bin', siteId, warehouseId);
    binC = await location('BIN-C', 'bin', siteId, warehouse2Id);
    const warehouseB = await location('WH-B', 'warehouse', siteBId);
    binSiteB = await location('BIN-SB', 'bin', siteBId, warehouseB);

    customerId = (
      await tenantPrisma().customer.create({
        data: {
          address_street: 'Teststraße 1',
          address_zip: '1010',
          address_city: 'Wien',
          address_country: 'AT',
          tenant_id: tenant.tenantId,
          first_name: 'Max',
          last_name: 'Mustermann',
          type: 'PRIVATE',
        },
      })
    ).id;
    itemId = (
      await tenantPrisma().catalogItem.create({
        data: {
          tenant_id: tenant.tenantId,
          sku: 'AUT1187-1',
          name: 'Move part',
          cost_price: 4.5,
          retail_price: 9.9,
        },
      })
    ).id;
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId).catch(
      () => undefined,
    );
    await teardownTestApp(app, prisma);
  });

  beforeEach(async () => {
    await tenantPrisma().catalogItemDefaultLocation.deleteMany({});
  });

  async function seedStock(quantity: number, reserved = 0) {
    await inSession(() =>
      ledger.recordTransactions([
        {
          itemId,
          locationId: binA,
          quantity,
          type: TransactionType.PURCHASE_RECEIPT,
          referenceId: 'aut1187-seed',
          costBasis: 4.5,
        },
      ]),
    );
    if (reserved > 0) {
      await tenantPrisma().inventoryStock.updateMany({
        where: { catalog_item_id: itemId, location_id: binA },
        data: { quantity_reserved: reserved },
      });
    }
  }

  /** Stock rows of one test never leak into the next one. */
  async function resetStock() {
    await tenantPrisma().inventoryStock.updateMany({
      where: { catalog_item_id: itemId },
      data: { quantity_on_hand: 0, quantity_reserved: 0 },
    });
  }

  const countTransfers = () =>
    tenantPrisma().inventoryTransaction.count({
      where: { item_id: itemId, type: { in: ['TRANSFER_OUT', 'TRANSFER_IN'] } },
    });

  const averageCost = async () => {
    const site = await tenantPrisma().site.findFirstOrThrow({
      where: { id: siteId },
    });
    const valuation = await tenantPrisma().inventoryValuation.findFirst({
      where: { legal_entity_id: site.legal_entity_id, catalog_item_id: itemId },
    });
    return valuation?.average_unit_cost?.toString() ?? null;
  };

  it('moves 3 of 5 free units from bin A to bin B in one posting group at unchanged average cost (scenario 1)', async () => {
    await seedStock(5);
    const averageBefore = await averageCost();

    const res = await move({
      fromLocationId: binA,
      toLocationId: binB,
      quantity: 3,
    }).expect(201);

    expect(await onHand(binA)).toBe(2);
    expect(await onHand(binB)).toBe(3);
    const rows = await tenantPrisma().inventoryTransaction.findMany({
      where: { movement_group_id: res.body.movementGroupId },
    });
    expect(rows.map((row) => row.type).sort()).toEqual([
      'TRANSFER_IN',
      'TRANSFER_OUT',
    ]);
    expect(new Set(rows.map((row) => row.cost_basis?.toString())).size).toBe(1);
    expect(await averageCost()).toBe(averageBefore);

    // Anti-criterion: verifyLedgerIntegrity stays green after the move.
    const integrity = await inSession(async () => [
      await ledger.verifyLedgerIntegrity(itemId, binA),
      await ledger.verifyLedgerIntegrity(itemId, binB),
    ]);
    expect(integrity).toEqual([true, true]);
    await resetStock();
  });

  it('refuses a quantity above on_hand - reserved with 422 and moves nothing (scenario 2, reserved stock never moves)', async () => {
    await seedStock(5, 2);
    const transfersBefore = await countTransfers();

    const res = await move({
      fromLocationId: binA,
      toLocationId: binB,
      quantity: 4,
    }).expect(422);

    expect(res.body.code).toBe('STOCK_MOVE_INSUFFICIENT_AVAILABLE');
    expect(await onHand(binA)).toBe(5);
    expect(await onHand(binB)).toBe(0);
    expect(await countTransfers()).toBe(transfersBefore);

    await move({
      fromLocationId: binA,
      toLocationId: binB,
      quantity: 3,
    }).expect(201);
    expect(await onHand(binA)).toBe(2);
    await resetStock();
  });

  it('refuses a move into a bin that would exceed the stock limit with 400 STOCK_QUANTITY_LIMIT_EXCEEDED (AUT-2419)', async () => {
    await seedStock(5);
    await tenantPrisma().inventoryStock.upsert({
      where: {
        tenant_id_catalog_item_id_site_id_location_id: {
          tenant_id: tenant.tenantId,
          catalog_item_id: itemId,
          site_id: siteId,
          location_id: binB,
        },
      },
      create: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        catalog_item_id: itemId,
        location_id: binB,
        quantity_on_hand: 9_999_999,
        quantity_reserved: 0,
      },
      update: { quantity_on_hand: 9_999_999 },
    });

    const res = await move({
      fromLocationId: binA,
      toLocationId: binB,
      quantity: 5,
    }).expect(400);

    expect(res.body).toMatchObject({
      code: 'STOCK_QUANTITY_LIMIT_EXCEEDED',
      max: '9999999.999',
    });
    expect(await onHand(binA)).toBe(5);
    expect(await onHand(binB)).toBe(9_999_999);
    await resetStock();
  });

  it.each([99_999_999, 100_000.001])(
    'refuses move quantity %s with 400 STOCK_QUANTITY_TOO_LARGE, not 500',
    async (quantity) => {
      const res = await move({
        fromLocationId: binA,
        toLocationId: binB,
        quantity,
      }).expect(400);
      expect(res.body).toMatchObject({
        code: 'STOCK_QUANTITY_TOO_LARGE',
        max: '100000',
      });
    },
  );

  it('refuses a target in another site with 422 (scenario 3)', async () => {
    await seedStock(2);

    const res = await move({
      fromLocationId: binA,
      toLocationId: binSiteB,
      quantity: 1,
    }).expect(422);

    expect(res.body.code).toBe('STOCK_MOVE_CROSS_SITE');
    expect(await onHand(binA)).toBe(2);
    expect(await onHand(binSiteB)).toBe(0);
    await resetStock();
  });

  it('moves between warehouses of the same site', async () => {
    await seedStock(2);
    await move({
      fromLocationId: binA,
      toLocationId: binC,
      quantity: 1,
    }).expect(201);
    expect(await onHand(binC)).toBe(1);
    await resetStock();
  });

  it('sets the target bin as default of its warehouse and refuses to clear it while it holds stock', async () => {
    await seedStock(2);
    await move({
      fromLocationId: binA,
      toLocationId: binB,
      quantity: 2,
      setAsDefault: true,
    }).expect(201);

    const stored = await tenantPrisma().catalogItemDefaultLocation.findMany({
      where: { catalog_item_id: itemId },
    });
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      location_id: binB,
      warehouse_root_id: warehouseId,
    });

    const list = await request(app.getHttpServer())
      .get('/api/inventory')
      .query({ search: 'AUT1187-1' })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(list.body.data[0].default_location).toBe('BIN-B');

    const refused = await request(app.getHttpServer())
      .delete(`/api/inventory/${itemId}/default-location`)
      .query({ warehouseRootId: warehouseId })
      .set('Authorization', `Bearer ${token}`)
      .expect(422);
    expect(refused.body.code).toBe('DEFAULT_LOCATION_HOLDS_STOCK');

    await move({
      fromLocationId: binB,
      toLocationId: binA,
      quantity: 2,
    }).expect(201);
    await request(app.getHttpServer())
      .delete(`/api/inventory/${itemId}/default-location`)
      .query({ warehouseRootId: warehouseId })
      .set('Authorization', `Bearer ${token}`)
      .expect(204);
    expect(
      await tenantPrisma().catalogItemDefaultLocation.count({
        where: { catalog_item_id: itemId },
      }),
    ).toBe(0);
    await resetStock();
  });

  it.each<{ role: TenantMemberRole; status: number }>([
    { role: 'TECH', status: 403 },
    { role: 'ACCOUNTING', status: 403 },
    { role: 'SALES', status: 201 },
    { role: 'ADMIN', status: 201 },
    { role: 'OWNER', status: 201 },
  ])(
    'answers the move endpoint with $status for role $role (scenario 7)',
    async ({ role, status }) => {
      await seedStock(2);
      const roleToken = await createRoleBearer(
        app,
        prisma,
        tenant,
        siteId,
        role,
      );
      await move(
        { fromLocationId: binA, toLocationId: binB, quantity: 1 },
        roleToken,
      ).expect(status);

      expect(await onHand(binB)).toBe(status === 201 ? 1 : 0);
      await resetStock();
    },
  );

  it('answers clearing a default bin with 403 for TECH', async () => {
    const roleToken = await createRoleBearer(
      app,
      prisma,
      tenant,
      siteId,
      'TECH',
    );
    await request(app.getHttpServer())
      .delete(`/api/inventory/${itemId}/default-location`)
      .set('Authorization', `Bearer ${roleToken}`)
      .expect(403);
  });

  describe('staging totes and transit locations (AUT-3136)', () => {
    let toteId: string;
    let transitId: string;
    let foreignToteId: string;

    beforeAll(async () => {
      const location = async (
        code: string,
        type: 'staging_tote' | 'in_transit',
        site: string,
      ) =>
        (
          await tenantPrisma().storageLocation.create({
            data: {
              tenant_id: tenant.tenantId,
              site_id: site,
              code,
              name: code,
              type,
            },
          })
        ).id;
      toteId = await location('AUT3136-TOTE', 'staging_tote', siteId);
      transitId = await location('AUT3136-TRANSIT', 'in_transit', siteId);
      foreignToteId = await location('AUT3136-TOTE-B', 'staging_tote', siteBId);
    });

    const post = (path: string, body: Record<string, unknown>) =>
      request(app.getHttpServer())
        .post(`/api/inventory${path}`)
        .set('Authorization', `Bearer ${token}`)
        .send(body);
    const countRows = () =>
      tenantPrisma().inventoryTransaction.count({
        where: { tenant_id: tenant.tenantId },
      });

    it.each(['tote', 'transit'])(
      'WHEN stock is moved, received or corrected at a %s location THEN 422 and nothing is booked',
      async (kind) => {
        await seedStock(2);
        const blocked = kind === 'tote' ? toteId : transitId;
        const rowsBefore = await countRows();
        const attempts = [
          () =>
            post(`/${itemId}/move`, {
              fromLocationId: binA,
              toLocationId: blocked,
              quantity: 1,
            }),
          () =>
            post(`/${itemId}/move`, {
              fromLocationId: blocked,
              toLocationId: binA,
              quantity: 1,
            }),
          () =>
            post(`/${itemId}/receive`, { locationId: blocked, quantity: 1 }),
          () =>
            post(`/${itemId}/adjust`, {
              locationId: blocked,
              quantity: 1,
              reason: 'FOUND',
            }),
          () =>
            post(`/${itemId}/adjust`, {
              locationId: blocked,
              countedQuantity: 1,
              expectedQuantity: 0,
              reason: 'INVENTORY_COUNT',
            }),
        ];

        for (const attempt of attempts) {
          const res = await attempt().expect(422);
          expect(res.body.code).toBe('STOCK_LOCATION_PICKING_MANAGED');
        }

        expect(await countRows()).toBe(rowsBefore);
        expect(await onHand(binA)).toBe(2);
        expect(await onHand(blocked)).toBe(0);
        await resetStock();
      },
    );

    it('WHEN a part is created with opening stock in a tote THEN 422 and no part is created', async () => {
      const res = await post('', {
        sku: 'AUT3136-NEW',
        name: 'Tote opening stock',
        cost_price: 1,
        retail_price: 2,
        initial_stock: { locationId: toteId, quantity: 1 },
      }).expect(422);

      expect(res.body.code).toBe('STOCK_LOCATION_PICKING_MANAGED');
      expect(
        await tenantPrisma().catalogItem.count({
          where: { sku: 'AUT3136-NEW' },
        }),
      ).toBe(0);
    });

    it('WHEN the tote belongs to a site the caller has not access to THEN it stays "not found"', async () => {
      const roleToken = await createRoleBearer(
        app,
        prisma,
        tenant,
        siteId,
        'ADMIN',
      );

      const res = await move(
        { fromLocationId: binA, toLocationId: foreignToteId, quantity: 1 },
        roleToken,
      ).expect(404);

      expect(res.body.code).not.toBe('STOCK_LOCATION_PICKING_MANAGED');
    });
  });

  describe('concurrent moves and workshop picks (scenario 4)', () => {
    const onHandByLocation = async (item: string) =>
      new Map(
        (
          await tenantPrisma().inventoryStock.findMany({
            where: { catalog_item_id: item },
          })
        ).map((stock) => [stock.location_id, Number(stock.quantity_on_hand)]),
      );

    async function concurrencyFixture() {
      const stamp = randomUUID().slice(0, 8);
      const location = async (code: string, type: 'bin' | 'staging_tote') =>
        (
          await tenantPrisma().storageLocation.create({
            data: {
              tenant_id: tenant.tenantId,
              site_id: siteId,
              code: `${code}-${stamp}`,
              name: `${code}-${stamp}`,
              type,
            },
          })
        ).id;
      const sourceBin = await location('SRC', 'bin');
      const targetBin = await location('DST', 'bin');
      const tote = await location('TOTE', 'staging_tote');
      const item = await tenantPrisma().catalogItem.create({
        data: {
          tenant_id: tenant.tenantId,
          sku: `AUT1187-C-${stamp}`,
          name: 'Concurrent part',
          cost_price: 10,
          retail_price: 20,
        },
      });
      const vehicle = await tenantPrisma().vehicle.create({
        data: {
          tenant_id: tenant.tenantId,
          vin: `VIN-${randomUUID()}`,
          make: 'VW',
          model: 'Golf',
          year: 2022,
          customer_id: customerId,
        },
      });
      const orderId = (
        await request(app.getHttpServer())
          .post('/api/workshop/orders')
          .set('Authorization', `Bearer ${token}`)
          .send({
            customerId,
            vehicleId: vehicle.id,
            odometer: 50000,
            fuelLevel: 80,
            notes: 'AUT-1187',
          })
          .expect(201)
      ).body.id as string;
      const taskId = (
        await request(app.getHttpServer())
          .post(`/api/workshop/orders/${orderId}/tasks`)
          .set('Authorization', `Bearer ${token}`)
          .send({ title: 'Pick task' })
          .expect(201)
      ).body.id as string;
      const line = await tenantPrisma().workshopTaskLineItem.create({
        data: {
          tenant_id: tenant.tenantId,
          workshop_task_id: taskId,
          type: 'PART',
          part_execution_status: 'PENDING_PICK',
          item_no: `C-${stamp}`,
          description: 'Concurrent part',
          quantity: 1,
          unit_price: 20,
          catalog_item_id: item.id,
        },
      });
      await tenantPrisma().partsReservation.create({
        data: {
          tenant_id: tenant.tenantId,
          workshop_task_line_item_id: line.id,
          location_id: sourceBin,
          kind: 'ON_HAND',
          quantity: 1,
        },
      });
      await tenantPrisma().inventoryStock.create({
        data: {
          tenant_id: tenant.tenantId,
          catalog_item_id: item.id,
          site_id: siteId,
          location_id: sourceBin,
          quantity_on_hand: 3,
          quantity_reserved: 1,
        },
      });
      return {
        orderId,
        lineId: line.id,
        itemId: item.id,
        sourceBin,
        targetBin,
        tote,
      };
    }

    it('finishes a scanner move and a web workshop pick on the same stock rows without deadlock (scenario 4)', async () => {
      const mover = app.get(StockMoveService);
      const picker = app.get(WorkshopPickPartsService);

      for (let round = 0; round < 4; round += 1) {
        const f = await concurrencyFixture();
        const [moved, picked] = await inSession(() =>
          Promise.all([
            mover.moveWithinSite({
              itemId: f.itemId,
              fromLocationId: f.sourceBin,
              toLocationId: f.targetBin,
              quantity: 2,
            }),
            picker.pickParts(f.orderId, {
              destinationLocationId: f.tote,
              items: [{ workshopTaskLineItemId: f.lineId, quantity: 1 }],
            }),
          ]),
        );

        expect(moved.quantity).toBe('2');
        expect(picked.stagingLocationId).toBe(f.tote);
        const byLocation = await onHandByLocation(f.itemId);
        expect(byLocation.get(f.sourceBin)).toBe(0);
        expect(byLocation.get(f.targetBin)).toBe(2);
        expect(byLocation.get(f.tote)).toBe(1);
      }
    }, 60_000);

    it('finishes two opposite moves between the same bins without deadlock', async () => {
      const mover = app.get(StockMoveService);
      const f = await concurrencyFixture();
      await tenantPrisma().inventoryStock.create({
        data: {
          tenant_id: tenant.tenantId,
          catalog_item_id: f.itemId,
          site_id: siteId,
          location_id: f.targetBin,
          quantity_on_hand: 2,
          quantity_reserved: 0,
        },
      });

      await inSession(() =>
        Promise.all([
          mover.moveWithinSite({
            itemId: f.itemId,
            fromLocationId: f.sourceBin,
            toLocationId: f.targetBin,
            quantity: 1,
          }),
          mover.moveWithinSite({
            itemId: f.itemId,
            fromLocationId: f.targetBin,
            toLocationId: f.sourceBin,
            quantity: 1,
          }),
        ]),
      );

      const byLocation = await onHandByLocation(f.itemId);
      expect(byLocation.get(f.sourceBin)).toBe(3);
      expect(byLocation.get(f.targetBin)).toBe(2);
    }, 60_000);

    it('lets only one of two parallel moves take the same free units', async () => {
      const mover = app.get(StockMoveService);
      const f = await concurrencyFixture();

      const results = await inSession(() =>
        Promise.allSettled([
          mover.moveWithinSite({
            itemId: f.itemId,
            fromLocationId: f.sourceBin,
            toLocationId: f.targetBin,
            quantity: 2,
          }),
          mover.moveWithinSite({
            itemId: f.itemId,
            fromLocationId: f.sourceBin,
            toLocationId: f.targetBin,
            quantity: 2,
          }),
        ]),
      );

      expect(results.map((result) => result.status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      const source = await tenantPrisma().inventoryStock.findFirstOrThrow({
        where: { catalog_item_id: f.itemId, location_id: f.sourceBin },
      });
      expect(Number(source.quantity_on_hand)).toBe(1);
      expect(Number(source.quantity_reserved)).toBe(1);
    }, 60_000);
  });
});
