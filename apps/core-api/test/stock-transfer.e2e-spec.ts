import { createE2eApp } from './helpers/e2e-suite.js';
import { countDbStatements } from './helpers/db-statement-counter.js';
import { sendWhileWorkHoldsTask } from './helpers/workshop-lock-order.js';
import { countStockTransferActionStatements } from './helpers/stock-transfer-statement-counter.js';
import { INestApplication } from '@nestjs/common';
import { sendWhileIntakeHoldsSettings } from './helpers/lock-order.js';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { installTypst } from '../src/pdf-typst/typst-pdf.spec.support.js';
import { LedgerService } from '../src/inventory/ledger.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SiteService } from '../src/site/site.service.js';
import { StockTransferReservationExpiryService } from '../src/stock-transfer/stock-transfer-reservation-expiry.service.js';
import { NotificationEventType, TransactionType } from '@prisma/client';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import { guardedPriceTestHooks } from '../src/inventory/guarded-price/guarded-price-test-hooks.js';

/**
 * AUT-466: same-GmbH stock transfers between the MAIN and GRZ sites used to
 * return HTTP 500 from POST /api/stock-transfers. These e2e cases run the
 * real Nest pipeline and Postgres (no Prisma mocks), in both directions and
 * with and without an optional source bin.
 */
describe('Stock transfers MAIN <-> GRZ (AUT-466, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let authService: AuthService;
  let siteService: SiteService;

  let tenant: TestTenantResult;
  let mainSiteId: string;
  let grzSiteId: string;
  let mainBinId: string;
  let grzBinId: string;
  let catalogItemId: string;

  beforeAll(async () => {
    app = await createE2eApp();

    prisma = app.get<PrismaService>(PrismaService);
    authService = app.get<AuthService>(AuthService);
    siteService = app.get<SiteService>(SiteService);
  });

  beforeEach(async () => {
    tenant = await createTestTenant(prisma, 'aut466');
    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);

    const user = await tenantPrisma.user.findFirstOrThrow({
      where: { email: tenant.email },
      select: { id: true },
    });
    const main = await tenantPrisma.site.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, code: 'MAIN' },
      select: { id: true, legal_entity_id: true },
    });
    mainSiteId = main.id;

    // GRZ lives under the same legal entity as MAIN (same GmbH).
    const grz = await runWithTenantContext(tenant.tenantId, () =>
      siteService.createSite({
        legalEntityId: main.legal_entity_id,
        code: 'GRZ',
        name: 'Graz Workshop',
      }),
    );
    grzSiteId = grz.id;
    await runWithTenantContext(tenant.tenantId, () =>
      siteService.addSiteMembership(grzSiteId, { userId: user.id }),
    );

    const mainBin = await tenantPrisma.storageLocation.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: mainSiteId,
        code: 'BIN-A1',
        name: 'Bin A1',
        type: 'bin',
      },
      select: { id: true },
    });
    mainBinId = mainBin.id;

    const grzBin = await tenantPrisma.storageLocation.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: grzSiteId,
        code: 'BIN-G1',
        name: 'Bin G1',
        type: 'bin',
      },
      select: { id: true },
    });
    grzBinId = grzBin.id;

    const item = await tenantPrisma.catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: `AUT466-${Date.now()}`,
        name: 'Brake pad set',
        retail_price: 49.9,
        cost_price: 20,
      },
      select: { id: true },
    });
    catalogItemId = item.id;
  });

  afterEach(async () => {
    guardedPriceTestHooks.failTxEAfterJournalLock = false;
    await cleanupTestTenantGraph(prisma, tenant.tenantId).catch(
      () => undefined,
    );
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  const token = () => createTestAuthToken(authService, tenant);

  function postTransfer(body: Record<string, unknown>) {
    return request(app.getHttpServer())
      .post('/api/stock-transfers')
      .set('Authorization', `Bearer ${token()}`)
      .send(body);
  }

  function postAction(
    transferId: string,
    action:
      | 'approve'
      | 'reject'
      | 'cancel'
      | 'ship'
      | 'receive'
      | 'return'
      | 'found'
      | 'write-off'
      | 'accept-return',
    body: Record<string, unknown>,
    authToken: string = token(),
  ) {
    return request(app.getHttpServer())
      .post(`/api/stock-transfers/${transferId}/${action}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send(body);
  }

  async function seedBinStock(siteId: string, locationId: string, qty: number) {
    await createTenantAwarePrisma(
      prisma,
      tenant.tenantId,
    ).inventoryStock.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        catalog_item_id: catalogItemId,
        location_id: locationId,
        quantity_on_hand: qty,
      },
    });
  }

  async function onHandAt(locationId: string): Promise<number> {
    const stock = await createTenantAwarePrisma(
      prisma,
      tenant.tenantId,
    ).inventoryStock.findFirst({
      where: { catalog_item_id: catalogItemId, location_id: locationId },
      select: { quantity_on_hand: true },
    });
    return Number(stock?.quantity_on_hand ?? 0);
  }

  /** Creates `count` catalog items, each with `onHand` (default 5) in the MAIN bin. */
  async function seedStockedItems(
    count: number,
    onHand = 5,
  ): Promise<string[]> {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    const items = await Promise.all(
      Array.from({ length: count }, (_, index) =>
        tenantPrisma.catalogItem.create({
          data: {
            tenant_id: tenant.tenantId,
            sku: `AUT861-${Date.now()}-${index}`,
            name: `Part ${index}`,
            retail_price: 10,
            cost_price: 5,
          },
          select: { id: true },
        }),
      ),
    );
    await tenantPrisma.inventoryStock.createMany({
      data: items.map((item) => ({
        tenant_id: tenant.tenantId,
        site_id: mainSiteId,
        catalog_item_id: item.id,
        location_id: mainBinId,
        quantity_on_hand: onHand,
      })),
    });
    return items.map((item) => item.id);
  }

  /**
   * Drives a MAIN -> GRZ transfer of `lineCount` lines up to `action` and counts that request's SQL
   * statements. Every line requests (and receives) quantity 2 unless `lineQuantities` gives one
   * distinct quantity per line.
   */
  async function statementsForAction(
    action: 'create' | 'approve' | 'ship' | 'receive',
    lineCount: number,
    lineQuantities?: number[],
  ) {
    const quantities =
      lineQuantities ?? Array.from({ length: lineCount }, () => 2);
    const itemIds = await seedStockedItems(
      quantities.length,
      Math.max(...quantities),
    );
    const statements = (send: () => Promise<{ status: number }>) =>
      countStockTransferActionStatements(async () => {
        expect((await send()).status).toBeLessThan(300);
      });

    const createRequest = () =>
      postTransfer({
        fromSiteId: mainSiteId,
        toSiteId: grzSiteId,
        lines: itemIds.map((itemId, index) => ({
          catalogItemId: itemId,
          requestedQty: quantities[index],
          sourceLocationId: mainBinId,
        })),
      });
    if (action === 'create') {
      return statements(createRequest);
    }

    const created = await createRequest().expect(201);
    const createdLines: Array<{ id: string; requestedQty: string }> =
      created.body.lines;
    const lineIds = createdLines.map((line) => line.id);
    if (action === 'approve') {
      return statements(() =>
        postAction(created.body.id, 'approve', { expectedVersion: 1 }),
      );
    }
    await postAction(created.body.id, 'approve', { expectedVersion: 1 }).expect(
      201,
    );
    const ship = () =>
      postAction(created.body.id, 'ship', {
        expectedVersion: 2,
        lines: lineIds.map((id) => ({ id })),
      });
    if (action === 'ship') {
      return statements(ship);
    }
    await ship().expect(201);
    return statements(() =>
      postAction(created.body.id, 'receive', {
        expectedVersion: 3,
        idempotencyKey: `aut861-${lineCount}-${lineQuantities ? 'distinct' : 'equal'}`,
        lines: createdLines.map((line) => ({
          id: line.id,
          receiveQty: Number(line.requestedQty),
          destLocationId: grzBinId,
        })),
      }),
    );
  }

  describe('create (POST /api/stock-transfers)', () => {
    it('creates a MAIN -> GRZ request without a source bin (201, not 500)', async () => {
      const res = await postTransfer({
        fromSiteId: mainSiteId,
        toSiteId: grzSiteId,
        lines: [{ catalogItemId, requestedQty: 2 }],
      }).expect(201);

      expect(res.body).toMatchObject({
        fromSiteId: mainSiteId,
        toSiteId: grzSiteId,
        status: 'REQUESTED',
        version: 1,
      });
      expect(res.body.transferNumber).toMatch(/^TR-\d{4}-\d{4}$/);
      expect(res.body.lines).toHaveLength(1);
      expect(res.body.lines[0]).toMatchObject({
        catalogItemId,
        requestedQty: '2',
        sourceLocationId: null,
      });
    });

    it('creates a request while another document takes its number', async () => {
      const body = {
        fromSiteId: mainSiteId,
        toSiteId: grzSiteId,
        lines: [{ catalogItemId, requestedQty: 1 }],
      };
      // The first number creates the settings row that the other document holds.
      await postTransfer(body).expect(201);

      const res = await sendWhileIntakeHoldsSettings(
        {
          prisma,
          tenantPrisma: createTenantAwarePrisma(prisma, tenant.tenantId),
          tenantId: tenant.tenantId,
          siteId: mainSiteId,
        },
        () => postTransfer(body),
      );

      expect(res.status).toBe(201);
    }, 30_000);

    it('creates a MAIN -> GRZ request with a source bin on MAIN (201)', async () => {
      const res = await postTransfer({
        fromSiteId: mainSiteId,
        toSiteId: grzSiteId,
        lines: [
          { catalogItemId, requestedQty: 1, sourceLocationId: mainBinId },
        ],
      }).expect(201);

      expect(res.body.lines[0].sourceLocationId).toBe(mainBinId);
    });

    it('creates a GRZ -> MAIN request without a source bin (201, not 500)', async () => {
      const res = await postTransfer({
        fromSiteId: grzSiteId,
        toSiteId: mainSiteId,
        lines: [{ catalogItemId, requestedQty: 3 }],
      }).expect(201);

      expect(res.body).toMatchObject({
        fromSiteId: grzSiteId,
        toSiteId: mainSiteId,
        status: 'REQUESTED',
      });
    });

    it('creates a GRZ -> MAIN request with a source bin on GRZ (201)', async () => {
      const res = await postTransfer({
        fromSiteId: grzSiteId,
        toSiteId: mainSiteId,
        lines: [{ catalogItemId, requestedQty: 1, sourceLocationId: grzBinId }],
      }).expect(201);

      expect(res.body.lines[0].sourceLocationId).toBe(grzBinId);
    });

    it('lists the MAIN <-> GRZ requests the caller just created', async () => {
      const created = await postTransfer({
        fromSiteId: mainSiteId,
        toSiteId: grzSiteId,
        lines: [{ catalogItemId, requestedQty: 1 }],
      }).expect(201);

      const list = await request(app.getHttpServer())
        .get('/api/stock-transfers')
        .set('Authorization', `Bearer ${token()}`)
        .expect(200);

      expect(list.body).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: created.body.id,
            transferNumber: created.body.transferNumber,
            fromSiteId: mainSiteId,
            fromSiteName: expect.any(String),
            toSiteId: grzSiteId,
            toSiteName: 'Graz Workshop',
          }),
        ]),
      );
    });

    it('rejects a source bin that belongs to the other site with 422 (not 500)', async () => {
      const res = await postTransfer({
        fromSiteId: mainSiteId,
        toSiteId: grzSiteId,
        lines: [{ catalogItemId, requestedQty: 1, sourceLocationId: grzBinId }],
      }).expect(422);

      expect(res.body.code).toBe('STOCK_TRANSFER_SOURCE_BIN_INVALID');
    });

    it.each([
      [
        'create',
        () =>
          postTransfer({
            fromSiteId: mainSiteId,
            toSiteId: grzSiteId,
            lines: [{ catalogItemId, requestedQty: 100000000 }],
          }),
      ],
      [
        'approve',
        () =>
          postAction(randomUUID(), 'approve', {
            expectedVersion: 1,
            lines: [{ id: randomUUID(), approvedQty: 100000000 }],
          }),
      ],
      [
        'receive',
        () =>
          postAction(randomUUID(), 'receive', {
            expectedVersion: 1,
            idempotencyKey: 'aut1686-receive',
            lines: [
              {
                id: randomUUID(),
                receiveQty: 100000000,
                destLocationId: grzBinId,
              },
            ],
          }),
      ],
      [
        'return',
        () =>
          postAction(randomUUID(), 'return', {
            expectedVersion: 1,
            idempotencyKey: 'aut1686-return',
            reason: 'TRANSPORT_DAMAGE',
            lines: [{ id: randomUUID(), returnQty: 100000000 }],
          }),
      ],
    ])(
      'AUT-1686: %s with quantity 100000000 answers 400 STOCK_TRANSFER_QTY_TOO_LARGE (not 500)',
      async (_name, send) => {
        const res = await send().expect(400);

        expect(res.body.code).toBe('STOCK_TRANSFER_QTY_TOO_LARGE');
        expect(res.body.max).toBe(9999999.999);
      },
    );
  });

  describe('lifecycle (approve -> ship -> receive)', () => {
    it('MAIN -> GRZ: ships from the MAIN bin and receives into the GRZ bin', async () => {
      const { transferId, lineId } = await shipMainToGrz(2);

      const received = await receiveLine({
        transferId,
        lineId,
        destLocationId: grzBinId,
        qty: 2,
        idempotencyKey: 'aut466-main-grz-1',
      }).expect(200);

      expect(received.body.status).toBe('COMPLETED');
      expect(await onHandAt(mainBinId)).toBe(3);
      expect(await onHandAt(grzBinId)).toBe(2);
    });

    it('GRZ -> MAIN: source bin chosen at ship time, received into the MAIN bin', async () => {
      await seedBinStock(grzSiteId, grzBinId, 4);
      const { transferId, lineId } = await shipOneLineTransfer({
        fromSiteId: grzSiteId,
        toSiteId: mainSiteId,
        requestedQty: 3,
        shipSourceLocationId: grzBinId,
      });

      const received = await receiveLine({
        transferId,
        lineId,
        destLocationId: mainBinId,
        qty: 3,
        idempotencyKey: 'aut466-grz-main-1',
      }).expect(200);

      expect(received.body.status).toBe('COMPLETED');
      expect(await onHandAt(grzBinId)).toBe(1);
      expect(await onHandAt(mainBinId)).toBe(3);
    });
  });

  describe('ship with a conflicting source bin (AUT-2690)', () => {
    async function approvedMainTransfer() {
      await seedBinStock(mainSiteId, mainBinId, 5);
      const created = await postTransfer({
        fromSiteId: mainSiteId,
        toSiteId: grzSiteId,
        lines: [
          { catalogItemId, requestedQty: 1, sourceLocationId: mainBinId },
        ],
      }).expect(201);
      await postAction(created.body.id, 'approve', {
        expectedVersion: 1,
      }).expect(201);
      return { transferId: created.body.id, lineId: created.body.lines[0].id };
    }

    it('reports a bin of the other site as wrong site, not frozen', async () => {
      const { transferId, lineId } = await approvedMainTransfer();

      const res = await postAction(transferId, 'ship', {
        expectedVersion: 2,
        lines: [{ id: lineId, sourceLocationId: grzBinId }],
      }).expect(422);

      expect(res.body.code).toBe('STOCK_TRANSFER_BIN_WRONG_SITE');
    });

    it('keeps reporting a different bin of the right site as frozen', async () => {
      const { transferId, lineId } = await approvedMainTransfer();
      const otherBin = await createTenantAwarePrisma(
        prisma,
        tenant.tenantId,
      ).storageLocation.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: mainSiteId,
          code: 'BIN-A2',
          name: 'Bin A2',
          type: 'bin',
        },
        select: { id: true },
      });

      const res = await postAction(transferId, 'ship', {
        expectedVersion: 2,
        lines: [{ id: lineId, sourceLocationId: otherBin.id }],
      }).expect(422);

      expect(res.body.code).toBe('STOCK_TRANSFER_SOURCE_BIN_FROZEN');
    });
  });

  describe('ship from several bins (AUT-3547)', () => {
    let secondBinId: string;

    /** 3 in BIN-A1 and 3 in BIN-A2, 5 requested and approved. */
    async function approvedSplitCase() {
      const second = await createTenantAwarePrisma(
        prisma,
        tenant.tenantId,
      ).storageLocation.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: mainSiteId,
          code: 'BIN-A2',
          name: 'Bin A2',
          type: 'bin',
        },
        select: { id: true },
      });
      secondBinId = second.id;
      await seedBinStock(mainSiteId, mainBinId, 3);
      await seedBinStock(mainSiteId, secondBinId, 3);
      const created = await postTransfer({
        fromSiteId: mainSiteId,
        toSiteId: grzSiteId,
        lines: [{ catalogItemId, requestedQty: 5 }],
      }).expect(201);
      await postAction(created.body.id, 'approve', {
        expectedVersion: 1,
      }).expect(201);
      return {
        transferId: created.body.id as string,
        lineId: created.body.lines[0].id as string,
      };
    }

    const shipSplit = (
      transferId: string,
      lineId: string,
      first: number,
      second: number,
      authToken?: string,
    ) =>
      postAction(
        transferId,
        'ship',
        {
          expectedVersion: 2,
          lines: [
            {
              id: lineId,
              sources: [
                { locationId: mainBinId, quantity: first },
                { locationId: secondBinId, quantity: second },
              ],
            },
          ],
        },
        authToken,
      );

    function ledger(transferId: string) {
      return createTenantAwarePrisma(
        prisma,
        tenant.tenantId,
      ).inventoryTransaction.findMany({
        where: {
          tenant_id: tenant.tenantId,
          stock_transfer_id: transferId,
          location_id: { in: [mainBinId, secondBinId] },
        },
        orderBy: { seq: 'asc' },
        select: { type: true, location_id: true, quantity: true },
      });
    }

    it('ships 5 from two bins with one booking per bin, then returns, acceptance and history match per bin', async () => {
      const { transferId, lineId } = await approvedSplitCase();

      const shipped = await shipSplit(transferId, lineId, 3, 2).expect(201);

      expect(shipped.body.lines[0].sourceBins).toEqual([
        expect.objectContaining({ code: 'BIN-A1', quantity: '3' }),
        expect.objectContaining({ code: 'BIN-A2', quantity: '2' }),
      ]);
      expect(await onHandAt(mainBinId)).toBe(0);
      expect(await onHandAt(secondBinId)).toBe(1);
      expect(
        (await ledger(transferId)).map((row) => [
          row.type,
          row.location_id,
          Number(row.quantity),
        ]),
      ).toEqual([
        ['TRANSFER_OUT', mainBinId, -3],
        ['TRANSFER_OUT', secondBinId, -2],
      ]);

      const returned = await postAction(transferId, 'return', {
        expectedVersion: 3,
        idempotencyKey: 'aut3547-return',
        reason: 'WRONG_DELIVERY',
        lines: [{ id: lineId, returnQty: 4 }],
      }).expect(200);

      // AUT-3543: the goods are on the way back until the source site accepts them.
      expect(returned.body.lines[0].returningQty).toBe('4');
      expect(await onHandAt(mainBinId)).toBe(0);
      expect(await onHandAt(secondBinId)).toBe(1);

      const accepted = await postAction(transferId, 'accept-return', {
        expectedVersion: 4,
        idempotencyKey: 'aut3547-accept',
        lines: [
          {
            id: lineId,
            acceptQty: 4,
            disposition: 'RESTOCK',
            locationId: mainBinId,
          },
        ],
      }).expect(200);

      expect(accepted.body.lines[0].sourceBins).toEqual([
        expect.objectContaining({ code: 'BIN-A1', returnedQty: '3' }),
        expect.objectContaining({ code: 'BIN-A2', returnedQty: '1' }),
      ]);
      expect(await onHandAt(mainBinId)).toBe(4);
      expect(await onHandAt(secondBinId)).toBe(1);

      const history = await request(app.getHttpServer())
        .get(`/api/stock-transfers/${transferId}/history`)
        .set('Authorization', `Bearer ${token()}`)
        .expect(200);
      const linesOf = (kind: string) =>
        history.body
          .filter((event: { kind: string }) => event.kind === kind)
          .flatMap((event: { lines: unknown[] }) => event.lines)
          .map((line: { binCode: string; quantity: string }) => [
            line.binCode,
            line.quantity,
          ])
          .sort();
      expect(linesOf('SHIPPED')).toEqual([
        ['BIN-A1', '3'],
        ['BIN-A2', '2'],
      ]);
      // One booking per shipped bin share, both into the chosen bin.
      expect(linesOf('RETURNED')).toEqual([
        ['BIN-A1', '1'],
        ['BIN-A1', '3'],
      ]);
    });

    it.each([
      ['TECH', 'both sites', () => [mainSiteId, grzSiteId]],
      ['ACCOUNTING', 'both sites', () => [mainSiteId, grzSiteId]],
      ['SALES', 'the to-site only', () => [grzSiteId]],
    ] as const)(
      'WHEN a %s member of %s ships a split THEN 403 and nothing is booked',
      async (role, _sites, siteIds) => {
        const { transferId, lineId } = await approvedSplitCase();
        const bearer = await memberToken(role, siteIds());

        await shipSplit(transferId, lineId, 3, 2, bearer).expect(403);

        expect(await ledger(transferId)).toEqual([]);
        expect(await onHandAt(mainBinId)).toBe(3);
        expect(await onHandAt(secondBinId)).toBe(3);
      },
    );

    it('rejects a split that does not add up and books nothing', async () => {
      const { transferId, lineId } = await approvedSplitCase();

      const res = await shipSplit(transferId, lineId, 3, 1).expect(422);

      expect(res.body).toMatchObject({
        code: 'STOCK_TRANSFER_SOURCE_SPLIT_MISMATCH',
        assigned: '4',
        requested: '5',
      });
      expect(await ledger(transferId)).toEqual([]);
    });

    it('rejects a split with more than a bin holds and books nothing', async () => {
      const { transferId, lineId } = await approvedSplitCase();

      const res = await shipSplit(transferId, lineId, 1, 4).expect(422);

      expect(res.body).toMatchObject({
        code: 'STOCK_TRANSFER_INSUFFICIENT_STOCK',
        locationCode: 'BIN-A2',
      });
      expect(await ledger(transferId)).toEqual([]);
    });
  });

  function getDetail(transferId: string, authToken: string = token()) {
    return request(app.getHttpServer())
      .get(`/api/stock-transfers/${transferId}`)
      .set('Authorization', `Bearer ${authToken}`);
  }

  /** Requests, approves and ships a one-line transfer, returning its ids. */
  async function shipOneLineTransfer(transfer: {
    fromSiteId: string;
    toSiteId: string;
    requestedQty: number;
    /** Bin set on the request line; omit to choose it at ship time instead. */
    sourceLocationId?: string;
    shipSourceLocationId?: string;
  }) {
    const created = await postTransfer({
      fromSiteId: transfer.fromSiteId,
      toSiteId: transfer.toSiteId,
      lines: [
        {
          catalogItemId,
          requestedQty: transfer.requestedQty,
          ...(transfer.sourceLocationId
            ? { sourceLocationId: transfer.sourceLocationId }
            : {}),
        },
      ],
    }).expect(201);
    const transferId: string = created.body.id;
    const lineId: string = created.body.lines[0].id;

    await postAction(transferId, 'approve', { expectedVersion: 1 }).expect(201);
    await postAction(transferId, 'ship', {
      expectedVersion: 2,
      lines: [
        {
          id: lineId,
          ...(transfer.shipSourceLocationId
            ? { sourceLocationId: transfer.shipSourceLocationId }
            : {}),
        },
      ],
    }).expect(201);
    return { transferId, lineId };
  }

  /** Ships a stocked MAIN -> GRZ transfer of `qty`. */
  async function shipMainToGrz(qty: number) {
    await seedBinStock(mainSiteId, mainBinId, 5);
    return shipOneLineTransfer({
      fromSiteId: mainSiteId,
      toSiteId: grzSiteId,
      requestedQty: qty,
      sourceLocationId: mainBinId,
    });
  }

  function receiveLine(line: {
    transferId: string;
    lineId: string;
    destLocationId: string;
    qty: number;
    idempotencyKey: string;
    authToken?: string;
  }) {
    return postAction(
      line.transferId,
      'receive',
      {
        expectedVersion: 3,
        idempotencyKey: line.idempotencyKey,
        lines: [
          {
            id: line.lineId,
            receiveQty: line.qty,
            destLocationId: line.destLocationId,
          },
        ],
      },
      line.authToken ?? token(),
    );
  }

  async function createRequestedTransfer(
    lineCount: number,
    sourceBinIds: string[],
  ): Promise<string> {
    const itemIds = await seedStockedItems(lineCount);
    const created = await postTransfer({
      fromSiteId: mainSiteId,
      toSiteId: grzSiteId,
      lines: itemIds.map((itemId, index) => ({
        catalogItemId: itemId,
        requestedQty: 2,
        sourceLocationId: sourceBinIds[index % sourceBinIds.length],
      })),
    }).expect(201);
    return created.body.id as string;
  }

  describe('approval reserves the source stock (AUT-3548)', () => {
    async function requestOne(qty = 1) {
      const res = await postTransfer({
        fromSiteId: mainSiteId,
        toSiteId: grzSiteId,
        lines: [{ catalogItemId, requestedQty: qty }],
      }).expect(201);
      return {
        id: res.body.id as string,
        number: res.body.transferNumber as string,
        lineId: res.body.lines[0].id as string,
      };
    }

    const approve = (id: string) =>
      postAction(id, 'approve', { expectedVersion: 1 });

    async function reservedAt(locationId: string): Promise<number> {
      const stock = await createTenantAwarePrisma(
        prisma,
        tenant.tenantId,
      ).inventoryStock.findFirstOrThrow({
        where: { catalog_item_id: catalogItemId, location_id: locationId },
        select: { quantity_reserved: true },
      });
      return Number(stock.quantity_reserved);
    }

    beforeEach(async () => {
      await seedBinStock(mainSiteId, mainBinId, 1);
    });

    it('WHEN the last piece is approved twice THEN the second approval names the first transfer', async () => {
      const first = await requestOne();
      const second = await requestOne();

      const approved = await approve(first.id).expect(201);
      expect(approved.body.status).toBe('APPROVED');
      expect(await reservedAt(mainBinId)).toBe(1);

      const refused = await approve(second.id).expect(422);
      expect(refused.body).toMatchObject({
        code: 'STOCK_TRANSFER_RESERVED_ELSEWHERE',
        transferNumber: first.number,
      });
      expect(await reservedAt(mainBinId)).toBe(1);

      const stock = await request(app.getHttpServer())
        .get(`/api/inventory/${catalogItemId}/stock-by-location`)
        .set('Authorization', `Bearer ${token()}`)
        .expect(200);
      expect(stock.body[0].transfer_reservations).toEqual([
        { transfer_id: first.id, transfer_number: first.number, quantity: 1 },
      ]);
    });

    it('WHEN the holding transfer ships THEN the reservation is gone and the piece left once', async () => {
      const first = await requestOne();
      await approve(first.id).expect(201);
      const ship = () =>
        postAction(first.id, 'ship', {
          expectedVersion: 2,
          lines: [{ id: first.lineId, sourceLocationId: mainBinId }],
        });

      await ship().expect(201);
      await ship().expect(409);

      expect(await reservedAt(mainBinId)).toBe(0);
      expect(await onHandAt(mainBinId)).toBe(0);
    });

    it('WHEN the holding transfer is cancelled THEN the piece is free for the next approval', async () => {
      const first = await requestOne();
      await approve(first.id).expect(201);
      const cancel = () =>
        postAction(first.id, 'cancel', { expectedVersion: 2 });

      await cancel().expect(201);
      await cancel().expect(409);
      expect(await reservedAt(mainBinId)).toBe(0);

      const second = await requestOne();
      await approve(second.id).expect(201);
      expect(await reservedAt(mainBinId)).toBe(1);
    });

    it('WHEN ship and cancel run at the same time THEN one wins, one conflicts and nothing stays reserved', async () => {
      const first = await requestOne();
      await approve(first.id).expect(201);

      const results = await Promise.all([
        postAction(first.id, 'ship', {
          expectedVersion: 2,
          lines: [{ id: first.lineId, sourceLocationId: mainBinId }],
        }),
        postAction(first.id, 'cancel', { expectedVersion: 2 }),
      ]);

      expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
      expect(await reservedAt(mainBinId)).toBe(0);
    });

    it('WHEN an approval is older than 7 days THEN the expiry job gives the piece back once', async () => {
      const first = await requestOne();
      await approve(first.id).expect(201);
      const job = app.get(StockTransferReservationExpiryService);
      const eightDaysOn = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000);

      await job.run(new Date());
      expect(await reservedAt(mainBinId)).toBe(1);
      await job.run(eightDaysOn);
      await job.run(eightDaysOn);

      expect(await reservedAt(mainBinId)).toBe(0);
    });
  });

  describe('detail (GET /api/stock-transfers/:id, AUT-909)', () => {
    it('AUT-909 S1: detail returns bin codes for source and destination, not just UUIDs', async () => {
      const { transferId, lineId } = await shipMainToGrz(2);
      await receiveLine({
        transferId,
        lineId,
        destLocationId: grzBinId,
        qty: 2,
        idempotencyKey: 'aut909-detail-bins-1',
      }).expect(200);

      const detail = await getDetail(transferId).expect(200);

      expect(detail.body.lines[0]).toMatchObject({
        fromBinCode: 'BIN-A1',
        fromBinName: 'Bin A1',
        toBinCode: 'BIN-G1',
        toBinName: 'Bin G1',
        // existing fields keep their contract
        sourceLocationId: mainBinId,
        destLocationId: grzBinId,
      });
    });

    it('AUT-909 S2: detail resolves all line bins with a constant number of SQL statements (2 vs 10 lines)', async () => {
      const secondBin = await createTenantAwarePrisma(
        prisma,
        tenant.tenantId,
      ).storageLocation.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: mainSiteId,
          code: 'BIN-A2',
          name: 'Bin A2',
          type: 'bin',
        },
        select: { id: true },
      });
      const sourceBins = [mainBinId, secondBin.id];

      const detailRun = async (lineCount: number) => {
        const transferId = await createRequestedTransfer(lineCount, sourceBins);
        let lines: Array<{ sourceLocationId: string; fromBinCode: string }> =
          [];
        // Cold caches and background jobs only ever add statements, so the lowest of three counts is the request itself.
        const counts: number[] = [];
        for (let attempt = 0; attempt < 3; attempt += 1) {
          counts.push(
            await countDbStatements(async () => {
              const res = await getDetail(transferId).expect(200);
              lines = res.body.lines;
            }),
          );
        }
        return { statements: Math.min(...counts), lines };
      };

      const twoLines = await detailRun(2);
      const tenLines = await detailRun(10);

      expect(tenLines.statements).toBe(twoLines.statements);
      const expectedBinCode = (sourceLocationId: string) =>
        sourceLocationId === mainBinId ? 'BIN-A1' : 'BIN-A2';
      for (const run of [twoLines, tenLines]) {
        for (const line of run.lines) {
          expect(line.fromBinCode).toBe(expectedBinCode(line.sourceLocationId));
        }
      }
      expect(
        twoLines.lines.filter((line) => line.fromBinCode === 'BIN-A1'),
      ).toHaveLength(1);
      expect(
        twoLines.lines.filter((line) => line.fromBinCode === 'BIN-A2'),
      ).toHaveLength(1);
      expect(
        tenLines.lines.filter((line) => line.fromBinCode === 'BIN-A1'),
      ).toHaveLength(5);
      expect(
        tenLines.lines.filter((line) => line.fromBinCode === 'BIN-A2'),
      ).toHaveLength(5);
    });
  });

  it.each(['create', 'approve', 'ship', 'receive'] as const)(
    'AUT-861 S1: transfer %s sends the same number of SQL statements for 2 and 10 lines',
    async (action) => {
      if (action === 'create') {
        await postTransfer({
          fromSiteId: mainSiteId,
          toSiteId: grzSiteId,
          lines: [{ catalogItemId, requestedQty: 1 }],
        }).expect(201);
      }
      const twoLines = await statementsForAction(action, 2);
      const tenLines = await statementsForAction(action, 10);

      expect(tenLines).toBe(twoLines);
    },
  );

  // The SE accepted writes grouped by delta (AUT-861): one updateMany per
  // distinct quantity, so statements grow with the number of distinct
  // quantities, not the number of lines. EQUAL_QUANTITY_STATEMENTS is the
  // equal-quantity cost of the action (10 lines sharing one quantity -> a
  // single group everywhere); it is pinned and re-asserted so a changed
  // fixed cost fails loudly instead of silently loosening the bound. Each
  // further distinct quantity opens one more grouped line update, plus for
  // ship/receive one more grouped stock-level increment: bound = C +
  // (lines - 1) * groups. A per-line fallback (stock update + read-back +
  // line update per line) pays three statements per line against the one or
  // two this bound allows and fails; deriving C live from the same run
  // would not, because the fallback inflates the equal-quantity baseline
  // too. For approve, per-line and grouped writes coincide when every
  // quantity is distinct - its existing 2-vs-10 S1 case is the guard there.
  // AUT-909 adds exactly one constant statement per action: the response read
  // resolves line bins in a single StorageLocation query (write-path reads stay bin-free).
  // Statement counts are the action's own transaction, BEGIN..COMMIT on the
  // connection that ran it (stockTransferTransactionStatements), so auth/tenant
  // lookups and SQL other work sends on other connections of this Jest process
  // are not included (the pg spy is process-wide). Every write and the response
  // read (attachLineBins / settleAndStoreCommand) run on `tx`. Ship is 2 below the
  // earlier BEGIN..COMMIT window (28): its ledger posting resolves authorized
  // sites through listAuthorizedSiteIds() on the pool, outside `tx` (receive
  // passes authorizedSiteIds). That lookup is constant per request, so it does not
  // change the per-quantity growth this bound guards. AUT-1185: ship and receive
  // write the ledger, which now resolves the principal's user id once (+1 statement).
  // AUT-1679: the transfer reads include each line's catalog item (sku + name) as one
  // batched relation query per read, and an action reads the transfer twice (+2 statements),
  // independent of the line count. AUT-1681: StockTransfer is audited so the history can
  // show approve/reject/cancel times; every guarded transfer update adds a constant
  // audit snapshot + insert (+3 statements; receive updates the transfer twice, +6).
  // AUT-2508: every grouped InventoryStock updateMany reads its row ids and sites first so that each stock row
  // emits one event with its id (+1 statement per quantity group, so +1 for equal quantities).
  // AUT-3548: the reservation is batched: approve claims expired holds, locks the bins, reads other
  // holds, then writes them (+8 statements); ship locks and releases its own hold (+5 statements).
  // Like the other grouped InventoryStock writes, each extra reserved quantity adds its own group.
  const DISTINCT_QUANTITY_BOUND = {
    approve: { equalQuantityStatements: 29, groupsPerExtraQuantity: 3 },
    ship: { equalQuantityStatements: 39, groupsPerExtraQuantity: 5 },
    receive: { equalQuantityStatements: 37, groupsPerExtraQuantity: 3 },
  } as const;

  it.each(['approve', 'ship', 'receive'] as const)(
    'AUT-861 S1: transfer %s with 10 distinct quantities pays grouped writes, not per-line writes',
    async (action) => {
      const equal = await statementsForAction(action, 10);
      expect(equal).toBe(
        DISTINCT_QUANTITY_BOUND[action].equalQuantityStatements,
      );

      const quantities = Array.from({ length: 10 }, (_, index) => index + 2);
      const distinct = await statementsForAction(action, 10, quantities);

      expect(distinct).toBeLessThanOrEqual(
        DISTINCT_QUANTITY_BOUND[action].equalQuantityStatements +
          DISTINCT_QUANTITY_BOUND[action].groupsPerExtraQuantity *
            (quantities.length - 1),
      );
    },
  );

  it.each(Array.from({ length: 10 }, (_, index) => index + 1))(
    'AUT-1020 S1: AUT-861 S1 receive with 10 distinct quantities passes on repeated run %i/10',
    async () => {
      await statementsForAction(
        'receive',
        10,
        Array.from({ length: 10 }, (_, index) => index + 2),
      );
    },
  );

  it('AUT-1020 S2: AUT-861 S1 receive stays below 300 after failTxEAfterJournalLock is enabled in the same worker', async () => {
    guardedPriceTestHooks.failTxEAfterJournalLock = true;
    try {
      await statementsForAction(
        'receive',
        10,
        Array.from({ length: 10 }, (_, index) => index + 2),
      );
    } finally {
      guardedPriceTestHooks.failTxEAfterJournalLock = false;
    }
  });

  it('AUT-1020 regression: orders tied-createdAt transfer lines by id asc and rejects receiveQty above shippedQty with 422', async () => {
    const quantities = Array.from({ length: 10 }, (_, index) => index + 2);
    const itemIds = await seedStockedItems(
      quantities.length,
      Math.max(...quantities),
    );
    const created = await postTransfer({
      fromSiteId: mainSiteId,
      toSiteId: grzSiteId,
      lines: itemIds.map((itemId, index) => ({
        catalogItemId: itemId,
        requestedQty: quantities[index],
        sourceLocationId: mainBinId,
      })),
    }).expect(201);

    const createdLines: Array<{
      id: string;
      requestedQty: string;
    }> = created.body.lines;
    const expectedIds = createdLines.map((line) => line.id).sort();
    expect(createdLines.map((line) => line.id)).toEqual(expectedIds);

    await postAction(created.body.id, 'approve', { expectedVersion: 1 }).expect(
      201,
    );
    await postAction(created.body.id, 'ship', {
      expectedVersion: 2,
      lines: createdLines.map((line) => ({ id: line.id })),
    }).expect(201);

    await postAction(created.body.id, 'receive', {
      expectedVersion: 3,
      idempotencyKey: 'aut1020-over-shipped-422',
      lines: createdLines.map((line, index) => ({
        id: line.id,
        receiveQty:
          index === 0
            ? Number(line.requestedQty) + 1
            : Number(line.requestedQty),
        destLocationId: grzBinId,
      })),
    }).expect(422);

    const received = await postAction(created.body.id, 'receive', {
      expectedVersion: 3,
      idempotencyKey: 'aut1020-exact-shipped-201',
      lines: createdLines.map((line) => ({
        id: line.id,
        receiveQty: Number(line.requestedQty),
        destLocationId: grzBinId,
      })),
    });
    expect(received.status).toBeLessThan(300);
  });

  it('AUT-861 S2: two transfers shipped at the same time leave on-hand equal to the ledger', async () => {
    await seedBinStock(mainSiteId, mainBinId, 5);
    const shipOutOfMainBin = async () => {
      const created = await postTransfer({
        fromSiteId: mainSiteId,
        toSiteId: grzSiteId,
        lines: [
          { catalogItemId, requestedQty: 2, sourceLocationId: mainBinId },
        ],
      }).expect(201);
      await postAction(created.body.id, 'approve', {
        expectedVersion: 1,
      }).expect(201);
      return () =>
        postAction(created.body.id, 'ship', {
          expectedVersion: 2,
          lines: [{ id: created.body.lines[0].id }],
        });
    };
    const ships = await Promise.all([shipOutOfMainBin(), shipOutOfMainBin()]);

    const responses = await Promise.all(ships.map((ship) => ship()));

    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    const ledger = await createTenantAwarePrisma(
      prisma,
      tenant.tenantId,
    ).inventoryTransaction.aggregate({
      where: { item_id: catalogItemId, location_id: mainBinId },
      _sum: { quantity: true },
    });
    expect(Number(ledger._sum.quantity)).toBe(-4);
    expect(await onHandAt(mainBinId)).toBe(1);
  });

  it('AUT-861 S3: a posting that fails on its second line writes nothing to the ledger', async () => {
    const [stockedItemId] = await seedStockedItems(1);
    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    const ledgerBefore = await tenantPrisma.inventoryTransaction.count();

    await expect(
      runWithTenantContext(tenant.tenantId, () =>
        prisma.$transaction((tx) =>
          app.get(LedgerService).recordTransactions(
            [
              {
                itemId: stockedItemId,
                locationId: mainBinId,
                quantity: -1,
                type: TransactionType.TRANSFER_OUT,
              },
              {
                itemId: catalogItemId,
                locationId: mainBinId,
                quantity: -1,
                type: TransactionType.TRANSFER_OUT,
              },
            ],
            tx,
            { authorizedSiteIds: [mainSiteId] },
          ),
        ),
      ),
    ).rejects.toThrow('Insufficient Stock');

    expect(await tenantPrisma.inventoryTransaction.count()).toBe(ledgerBefore);
    const stocked = await tenantPrisma.inventoryStock.findFirstOrThrow({
      where: { catalog_item_id: stockedItemId, location_id: mainBinId },
    });
    expect(Number(stocked.quantity_on_hand)).toBe(5);
    expect(await onHandAt(mainBinId)).toBe(0);
  });

  async function memberToken(
    role: 'ADMIN' | 'SALES' | 'TECH' | 'ACCOUNTING',
    siteIds: string[],
  ) {
    const unique = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    const firebaseUid = `e2e-member-${unique}`;
    const email = `member-${unique}@example.com`;
    const user = await prisma.user.create({
      data: {
        firebaseUid,
        email,
        active_tenant_id: tenant.tenantId,
        memberships: {
          create: { tenant_id: tenant.tenantId, role, is_active: true },
        },
      },
      select: { id: true },
    });
    for (const siteId of siteIds) {
      await createTenantAwarePrisma(
        prisma,
        tenant.tenantId,
      ).siteMembership.create({
        data: {
          tenant_id: tenant.tenantId,
          user_id: user.id,
          site_id: siteId,
          is_active: true,
        },
      });
    }
    return authService.createTestToken({
      sub: firebaseUid,
      email,
      tenantId: tenant.tenantId,
      role,
    });
  }

  describe('history (GET /api/stock-transfers/:id/history, AUT-1681)', () => {
    const UUID =
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

    function getHistory(transferId: string, authToken: string = token()) {
      return request(app.getHttpServer())
        .get(`/api/stock-transfers/${transferId}/history`)
        .set('Authorization', `Bearer ${authToken}`);
    }

    /** Gives the tenant's test user a display name so the history can show a name. */
    async function nameTestUser() {
      await prisma.user.update({
        where: { email: tenant.email },
        data: { firstName: 'Anna', lastName: 'Huber' },
      });
    }

    it('WHEN a transfer is approved, shipped, received twice and returned THEN the history lists every step with a name and the audit time', async () => {
      await nameTestUser();
      await seedBinStock(mainSiteId, mainBinId, 5);
      const { transferId, lineId } = await shipOneLineTransfer({
        fromSiteId: mainSiteId,
        toSiteId: grzSiteId,
        requestedQty: 3,
        sourceLocationId: mainBinId,
      });
      for (const [version, key] of [
        [3, 'aut1681-r1'],
        [4, 'aut1681-r2'],
      ] as const) {
        await postAction(transferId, 'receive', {
          expectedVersion: version,
          idempotencyKey: key,
          lines: [{ id: lineId, receiveQty: 1, destLocationId: grzBinId }],
        }).expect(200);
      }
      await postAction(transferId, 'return', {
        expectedVersion: 5,
        idempotencyKey: 'aut1681-ret',
        reason: 'WRONG_DELIVERY',
        lines: [{ id: lineId, returnQty: 1 }],
      }).expect(200);
      await postAction(transferId, 'accept-return', {
        expectedVersion: 6,
        idempotencyKey: 'aut1681-accept',
        lines: [
          {
            id: lineId,
            acceptQty: 1,
            disposition: 'RESTOCK',
            locationId: mainBinId,
          },
        ],
      }).expect(200);

      const history = await getHistory(transferId).expect(200);

      const events = history.body as Array<{
        kind: string;
        occurredAt: string | null;
        actorName: string | null;
        lines: Array<{ sku: string; quantity: string }>;
      }>;
      expect(events.map((event) => event.kind)).toEqual([
        'REQUESTED',
        'APPROVED',
        'SHIPPED',
        'RECEIVED',
        'RECEIVED',
        'RETURN_ANNOUNCED',
        'RETURNED',
      ]);
      for (const event of events) {
        expect(event.occurredAt).not.toBeNull();
        expect(event.actorName).toBe('Anna Huber');
      }
      expect(events[3].lines).toEqual([
        expect.objectContaining({ quantity: '1' }),
      ]);
      expect(events[5].lines).toEqual([
        expect.objectContaining({ quantity: '1' }),
      ]);
      expect(JSON.stringify(events)).not.toMatch(UUID);
      expect(JSON.stringify(events)).not.toContain('@');
    });

    it('WHEN a requested transfer is rejected with a reason THEN the history shows the audit time and the reason', async () => {
      await nameTestUser();
      const transferId = await createRequestedTransfer(1, [mainBinId]);
      await postAction(transferId, 'reject', {
        expectedVersion: 1,
        reason: 'Kein Bedarf',
      }).expect(201);

      const history = await getHistory(transferId).expect(200);

      expect(history.body.map((event: { kind: string }) => event.kind)).toEqual(
        ['REQUESTED', 'REJECTED'],
      );
      expect(history.body[1]).toMatchObject({
        reason: 'Kein Bedarf',
        occurredAt: expect.any(String),
      });
      expect(history.body[1].actorName).toBe('Anna Huber');
    });

    it('WHEN a requested transfer is cancelled with a reason THEN the history shows the audit time and the reason', async () => {
      const transferId = await createRequestedTransfer(1, [mainBinId]);
      await postAction(transferId, 'cancel', {
        expectedVersion: 1,
        reason: 'Doppelt angefragt',
      }).expect(201);

      const history = await getHistory(transferId).expect(200);

      expect(history.body[1]).toMatchObject({
        kind: 'CANCELLED',
        reason: 'Doppelt angefragt',
        occurredAt: expect.any(String),
      });
      // AUT-2558: a user without a name never shows the e-mail, the actor stays empty for the UI fallback.
      expect(history.body[1].actorName).toBeNull();
      expect(JSON.stringify(history.body)).not.toContain('@');
    });

    it.each([
      ['TECH', 403],
      ['ACCOUNTING', 403],
    ] as const)(
      'WHEN a %s member calls history THEN %i, same as the detail (TECH is mechanic-only, ACCOUNTING lacks stock.transfer.read, AUT-2748)',
      async (role, status) => {
        const transferId = await createRequestedTransfer(1, [mainBinId]);
        const bearer = await createMemberBearer(
          prisma,
          authService,
          tenant,
          role,
        );
        await request(app.getHttpServer())
          .get(`/api/stock-transfers/${transferId}/history`)
          .set('Authorization', bearer)
          .expect(status);
        await request(app.getHttpServer())
          .get(`/api/stock-transfers/${transferId}`)
          .set('Authorization', bearer)
          .expect(status);
      },
    );

    it('WHEN the caller is a member of neither site THEN history answers 404', async () => {
      const transferId = await createRequestedTransfer(1, [mainBinId]);
      const main = await createTenantAwarePrisma(
        prisma,
        tenant.tenantId,
      ).site.findFirstOrThrow({
        where: { id: mainSiteId },
        select: { legal_entity_id: true },
      });
      const third = await runWithTenantContext(tenant.tenantId, () =>
        siteService.createSite({
          legalEntityId: main.legal_entity_id,
          code: 'THR',
          name: 'Third site',
        }),
      );
      await getHistory(
        transferId,
        await memberToken('SALES', [third.id]),
      ).expect(404);
    });

    it('WHEN the caller is a member of the to-site only THEN history answers 200', async () => {
      const transferId = await createRequestedTransfer(1, [mainBinId]);
      const res = await getHistory(
        transferId,
        await memberToken('SALES', [grzSiteId]),
      ).expect(200);
      expect(res.body[0].kind).toBe('REQUESTED');
    });
  });

  describe('not arrived opens a clarification (AUT-3542)', () => {
    async function transitQty(): Promise<number> {
      const stock = await createTenantAwarePrisma(
        prisma,
        tenant.tenantId,
      ).inventoryStock.aggregate({
        where: {
          tenant_id: tenant.tenantId,
          catalog_item_id: catalogItemId,
          location: { type: 'in_transit' },
        },
        _sum: { quantity_on_hand: true },
      });
      return Number(stock._sum.quantity_on_hand ?? 0);
    }

    /** MAIN ships `qty` of 5 to GRZ and GRZ reports all of it as not arrived. */
    async function reportedMissing(qty = 2) {
      const shipped = await shipMainToGrz(qty);
      const res = await postAction(shipped.transferId, 'return', {
        expectedVersion: 3,
        idempotencyKey: 'aut3542-report',
        reason: 'NOT_ARRIVED',
        lines: [{ id: shipped.lineId, returnQty: qty }],
      }).expect(200);
      return { ...shipped, body: res.body };
    }

    const resolveBody = (
      lineId: string,
      qty: number,
      extra: Record<string, unknown> = {},
    ) => ({
      expectedVersion: 4,
      idempotencyKey: 'aut3542-resolve',
      lines: [{ id: lineId, qty }],
      ...extra,
    });

    async function openSteps(siteId: string): Promise<number> {
      const res = await request(app.getHttpServer())
        .get('/api/stock-transfers/open-steps')
        .query({ siteId })
        .set('Authorization', `Bearer ${token()}`)
        .expect(200);
      return res.body.count;
    }

    it('WHEN goods are reported as not arrived THEN no site gains available stock and the quantity stays in transit', async () => {
      const { body } = await reportedMissing();

      expect(body.status).toBe('SHIPPED');
      expect(body.lines[0]).toMatchObject({
        missingQty: '2',
        returnedQty: '0',
        lostQty: '0',
      });
      expect(await onHandAt(mainBinId)).toBe(3);
      expect(await onHandAt(grzBinId)).toBe(0);
      expect(await transitQty()).toBe(2);
    });

    it('WHEN a clarification is open THEN the source site has the open step and the destination has none', async () => {
      await reportedMissing();

      expect(await openSteps(mainSiteId)).toBe(1);
      expect(await openSteps(grzSiteId)).toBe(0);
    });

    it('WHEN only part is reported THEN the rest is still receivable and stays a step of the destination', async () => {
      const { transferId, lineId } = await shipMainToGrz(2);
      await postAction(transferId, 'return', {
        expectedVersion: 3,
        idempotencyKey: 'aut3542-part',
        reason: 'NOT_ARRIVED',
        lines: [{ id: lineId, returnQty: 1 }],
      }).expect(200);

      expect(await openSteps(grzSiteId)).toBe(1);
      const tooMuch = await postAction(transferId, 'receive', {
        expectedVersion: 4,
        idempotencyKey: 'aut3542-too-much',
        lines: [{ id: lineId, receiveQty: 2, destLocationId: grzBinId }],
      }).expect(422);
      expect(tooMuch.body.code).toBe(
        'STOCK_TRANSFER_RECEIVE_EXCEEDS_OUTSTANDING',
      );
    });

    it('WHEN the source site finds the goods THEN they are back on the source bin and the transfer closes', async () => {
      const { transferId, lineId } = await reportedMissing();

      const found = await postAction(
        transferId,
        'found',
        resolveBody(lineId, 2),
      ).expect(200);

      expect(found.body.status).toBe('COMPLETED');
      expect(found.body.lines[0]).toMatchObject({
        missingQty: '0',
        returnedQty: '2',
      });
      expect(await onHandAt(mainBinId)).toBe(5);
      expect(await onHandAt(grzBinId)).toBe(0);
      expect(await transitQty()).toBe(0);
    });

    it('WHEN the source site writes the loss off THEN a valued correction with text and transfer is booked', async () => {
      const { transferId, lineId } = await reportedMissing();

      const written = await postAction(
        transferId,
        'write-off',
        resolveBody(lineId, 2, { note: 'Paket nicht auffindbar' }),
      ).expect(200);

      expect(written.body.status).toBe('COMPLETED');
      expect(written.body.lines[0]).toMatchObject({
        missingQty: '0',
        lostQty: '2',
      });
      expect(await onHandAt(mainBinId)).toBe(3);
      expect(await onHandAt(grzBinId)).toBe(0);
      expect(await transitQty()).toBe(0);
      const booking = await createTenantAwarePrisma(
        prisma,
        tenant.tenantId,
      ).inventoryTransaction.findFirstOrThrow({
        where: {
          tenant_id: tenant.tenantId,
          stock_transfer_id: transferId,
          type: TransactionType.ADJUSTMENT,
        },
      });
      expect(Number(booking.quantity)).toBe(-2);
      expect(Number(booking.cost_basis)).toBe(20);
      expect(booking).toMatchObject({
        site_id: mainSiteId,
        reason: 'SHRINKAGE',
        note: 'Paket nicht auffindbar',
        reference_id: transferId,
      });
      const history = await request(app.getHttpServer())
        .get(`/api/stock-transfers/${transferId}/history`)
        .set('Authorization', `Bearer ${token()}`)
        .expect(200);
      expect(history.body.at(-1)).toMatchObject({
        kind: 'LOST',
        reason: 'Paket nicht auffindbar',
        lines: [expect.objectContaining({ quantity: '2' })],
      });
    });

    it('WHEN the same resolution is sent twice THEN it books once', async () => {
      const { transferId, lineId } = await reportedMissing();
      const body = resolveBody(lineId, 2, { note: 'Verlust' });

      await postAction(transferId, 'write-off', body).expect(200);
      await postAction(transferId, 'write-off', body).expect(200);

      expect(await transitQty()).toBe(0);
      expect(await onHandAt(mainBinId)).toBe(3);
    });

    it('WHEN more than the missing quantity is resolved THEN 422 with a code and nothing is booked', async () => {
      const { transferId, lineId } = await reportedMissing();

      const res = await postAction(
        transferId,
        'found',
        resolveBody(lineId, 3),
      ).expect(422);

      expect(res.body.code).toBe(
        'STOCK_TRANSFER_CLARIFICATION_EXCEEDS_MISSING',
      );
      expect(await transitQty()).toBe(2);
    });

    it('WHEN the write-off text is blank THEN 400', async () => {
      const { transferId, lineId } = await reportedMissing();

      await postAction(
        transferId,
        'write-off',
        resolveBody(lineId, 2, { note: '   ' }),
      ).expect(400);
    });

    it('WHEN the caller is a to-site-only member THEN both resolutions answer 403', async () => {
      const { transferId, lineId } = await reportedMissing();
      const grzAdmin = await memberToken('ADMIN', [grzSiteId]);

      await postAction(
        transferId,
        'found',
        resolveBody(lineId, 2),
        grzAdmin,
      ).expect(403);
      await postAction(
        transferId,
        'write-off',
        resolveBody(lineId, 2, { note: 'Verlust' }),
        grzAdmin,
      ).expect(403);
      expect(await transitQty()).toBe(2);
    });

    it.each([
      ['SALES', 'write-off'],
      ['TECH', 'write-off'],
      ['TECH', 'found'],
    ] as const)(
      'WHEN a %s member of the source site calls %s THEN 403',
      async (role, action) => {
        const { transferId, lineId } = await reportedMissing();

        await postAction(
          transferId,
          action,
          resolveBody(
            lineId,
            2,
            action === 'write-off' ? { note: 'Verlust' } : {},
          ),
          await memberToken(role, [mainSiteId]),
        ).expect(403);
        expect(await transitQty()).toBe(2);
      },
    );

    it('WHEN another tenant resolves the clarification THEN 404 and nothing is booked', async () => {
      const { transferId, lineId } = await reportedMissing();
      const other = await createTestTenant(prisma, 'aut3542-other');
      try {
        await postAction(
          transferId,
          'found',
          resolveBody(lineId, 2),
          createTestAuthToken(authService, other),
        ).expect(404);
        expect(await transitQty()).toBe(2);
      } finally {
        await cleanupTestTenantGraph(prisma, other.tenantId).catch(
          () => undefined,
        );
      }
    });
  });

  describe('documents (GET /api/stock-transfers/:id/document/:kind, AUT-1684)', () => {
    beforeAll(() => {
      installTypst();
    }, 180_000);

    function getDocument(
      transferId: string,
      kind: string,
      authToken: string = token(),
    ) {
      return request(app.getHttpServer())
        .get(`/api/stock-transfers/${transferId}/document/${kind}`)
        .set('Authorization', `Bearer ${authToken}`);
    }

    async function createApprovedTransfer(): Promise<string> {
      const transferId = await createRequestedTransfer(1, [mainBinId]);
      await postAction(transferId, 'approve', { expectedVersion: 1 }).expect(
        201,
      );
      return transferId;
    }

    it('WHEN a from-site member asks for the packing slip of an approved transfer THEN a PDF is returned', async () => {
      const transferId = await createApprovedTransfer();
      const res = await getDocument(transferId, 'packing-slip').expect(200);
      expect(res.headers['content-type']).toContain('application/pdf');
      expect(res.headers['content-disposition']).toContain('packing-slip-');
    });

    it('WHEN the caller is a member of neither site THEN the document answers 404', async () => {
      const transferId = await createApprovedTransfer();
      const main = await createTenantAwarePrisma(
        prisma,
        tenant.tenantId,
      ).site.findFirstOrThrow({
        where: { id: mainSiteId },
        select: { legal_entity_id: true },
      });
      const third = await runWithTenantContext(tenant.tenantId, () =>
        siteService.createSite({
          legalEntityId: main.legal_entity_id,
          code: 'THR',
          name: 'Third site',
        }),
      );
      await getDocument(
        transferId,
        'packing-slip',
        await memberToken('SALES', [third.id]),
      ).expect(404);
    });

    it('WHEN the caller is a to-site-only member THEN the delivery note is 200 and the packing slip 403', async () => {
      const { transferId } = await shipMainToGrz(2);
      const grzOnly = await memberToken('SALES', [grzSiteId]);
      await getDocument(transferId, 'delivery-note', grzOnly).expect(200);
      await getDocument(transferId, 'packing-slip', grzOnly).expect(403);
    });

    it('WHEN a TECH member asks for a document THEN 403', async () => {
      const transferId = await createApprovedTransfer();
      await getDocument(
        transferId,
        'packing-slip',
        await memberToken('TECH', [mainSiteId, grzSiteId]),
      ).expect(403);
    });

    it('WHEN the status does not allow the document THEN 400', async () => {
      const requested = await createRequestedTransfer(1, [mainBinId]);
      await getDocument(requested, 'packing-slip').expect(400);
      await getDocument(requested, 'delivery-note').expect(400);
      const approved = await createApprovedTransfer();
      await getDocument(approved, 'delivery-note').expect(400);
    });

    it('WHEN the kind is unknown THEN 400', async () => {
      const transferId = await createApprovedTransfer();
      await getDocument(transferId, 'invoice').expect(400);
    });
  });

  describe('notices for cancellation, difference and receipt (AUT-3555)', () => {
    async function notices(eventType: NotificationEventType) {
      return createTenantAwarePrisma(
        prisma,
        tenant.tenantId,
      ).notificationOutbox.findMany({
        where: { tenant_id: tenant.tenantId, event_type: eventType },
        select: { channel: true, payload: true },
      });
    }

    /** A MAIN -> GRZ request of 2 pieces, approved. */
    async function approved(workshopOrderId?: string) {
      await seedBinStock(mainSiteId, mainBinId, 5);
      const created = await postTransfer({
        fromSiteId: mainSiteId,
        toSiteId: grzSiteId,
        ...(workshopOrderId ? { workshopOrderId } : {}),
        lines: [
          {
            catalogItemId,
            requestedQty: 2,
            sourceLocationId: mainBinId,
          },
        ],
      }).expect(201);
      const transferId: string = created.body.id;
      await postAction(transferId, 'approve', { expectedVersion: 1 }).expect(
        201,
      );
      return { transferId, lineId: created.body.lines[0].id as string };
    }

    async function shipped(workshopOrderId?: string) {
      const transfer = await approved(workshopOrderId);
      await postAction(transfer.transferId, 'ship', {
        expectedVersion: 2,
        lines: [{ id: transfer.lineId }],
      }).expect(201);
      return transfer;
    }

    it('WHEN an approved transfer is cancelled THEN the source site gets one notice', async () => {
      const { transferId } = await approved();

      await postAction(transferId, 'cancel', { expectedVersion: 2 }).expect(
        201,
      );

      await expect(
        notices(NotificationEventType.STOCK_TRANSFER_CANCELLED),
      ).resolves.toEqual([
        expect.objectContaining({
          channel: 'IN_APP',
          payload: expect.objectContaining({ targetSiteId: mainSiteId }),
        }),
      ]);
    });

    it('WHEN a difference is reported THEN the source site gets part, quantity and reason once, also on a retry', async () => {
      const { transferId, lineId } = await shipped();
      const report = {
        expectedVersion: 3,
        idempotencyKey: 'aut3555-report',
        reason: 'NOT_ARRIVED',
        lines: [{ id: lineId, returnQty: 1 }],
      };

      await postAction(transferId, 'return', report).expect(200);
      await postAction(transferId, 'return', report).expect(200);

      await expect(
        notices(NotificationEventType.STOCK_TRANSFER_DISCREPANCY),
      ).resolves.toEqual([
        expect.objectContaining({
          payload: expect.objectContaining({
            targetSiteId: mainSiteId,
            reason: 'NOT_ARRIVED',
            lines: [
              expect.objectContaining({
                name: 'Brake pad set',
                quantity: '1',
              }),
            ],
          }),
        }),
      ]);
    });

    async function createOrder(siteId = grzSiteId): Promise<string> {
      const db = createTenantAwarePrisma(prisma, tenant.tenantId);
      const vehicle = await db.vehicle.create({
        data: {
          tenant_id: tenant.tenantId,
          make: 'Audi',
          model: 'A4',
          year: 2021,
          vin: `VIN-AUT3555-${randomUUID()}`,
        },
      });
      const order = await db.workshopOrder.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: siteId,
          order_number: `WO-AUT3555-${Date.now()}`,
          vehicle_id: vehicle.id,
          status: 'INTAKE',
        },
      });
      return order.id;
    }

    it('WHEN a transfer for a workshop order is received THEN the order site gets one notice', async () => {
      const { transferId, lineId } = await shipped(await createOrder());

      await postAction(transferId, 'receive', {
        expectedVersion: 3,
        idempotencyKey: 'aut3555-receive-order',
        lines: [{ id: lineId, receiveQty: 2, destLocationId: grzBinId }],
      }).expect(200);

      await expect(
        notices(NotificationEventType.STOCK_TRANSFER_RECEIVED),
      ).resolves.toEqual([
        expect.objectContaining({
          payload: expect.objectContaining({ targetSiteId: grzSiteId }),
        }),
      ]);
    });

    it('WHEN the order is at another site than the receiver can access THEN that site is told', async () => {
      const { transferId, lineId } = await shipped(
        await createOrder(mainSiteId),
      );

      await postAction(
        transferId,
        'receive',
        {
          expectedVersion: 3,
          idempotencyKey: 'aut3555-receive-other-site',
          lines: [{ id: lineId, receiveQty: 2, destLocationId: grzBinId }],
        },
        await memberToken('SALES', [grzSiteId]),
      ).expect(200);

      await expect(
        notices(NotificationEventType.STOCK_TRANSFER_RECEIVED),
      ).resolves.toEqual([
        expect.objectContaining({
          payload: expect.objectContaining({ targetSiteId: mainSiteId }),
        }),
      ]);
    });

    it('WHEN a transfer without a workshop order is received THEN nobody gets a notice', async () => {
      const { transferId, lineId } = await shipped();

      await postAction(transferId, 'receive', {
        expectedVersion: 3,
        idempotencyKey: 'aut3555-receive',
        lines: [{ id: lineId, receiveQty: 2, destLocationId: grzBinId }],
      }).expect(200);

      await expect(
        notices(NotificationEventType.STOCK_TRANSFER_RECEIVED),
      ).resolves.toEqual([]);
    });
  });

  describe('stock at other sites on the article page (AUT-3563)', () => {
    async function putStock(siteId: string, locationId: string, qty: number) {
      await createTenantAwarePrisma(
        prisma,
        tenant.tenantId,
      ).inventoryStock.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: siteId,
          catalog_item_id: catalogItemId,
          location_id: locationId,
          quantity_on_hand: qty,
        },
      });
    }

    async function grzOnlyToken() {
      const authToken = await memberToken('SALES', [grzSiteId]);
      const { user_id } = await createTenantAwarePrisma(
        prisma,
        tenant.tenantId,
      ).siteMembership.findFirstOrThrow({
        where: { tenant_id: tenant.tenantId, site_id: grzSiteId },
        orderBy: { createdAt: 'desc' },
        select: { user_id: true },
      });
      await prisma.user.update({
        where: { id: user_id },
        data: { active_site_id: grzSiteId },
      });
      return authToken;
    }

    function getOtherSites(authToken: string) {
      return request(app.getHttpServer())
        .get(`/api/inventory/${catalogItemId}/stock-other-sites`)
        .set('Authorization', `Bearer ${authToken}`);
    }

    it('WHEN a member of GRZ only opens the article THEN card and dialog show the same MAIN sum without bins or prices', async () => {
      await putStock(mainSiteId, mainBinId, 11);
      const grzOnly = await grzOnlyToken();

      const card = await getOtherSites(grzOnly).expect(200);
      const dialog = await request(app.getHttpServer())
        .get(
          `/api/inventory/stock-at-site?siteId=${mainSiteId}&itemIds=${catalogItemId}`,
        )
        .set('Authorization', `Bearer ${grzOnly}`)
        .expect(200);

      expect(card.body).toEqual([
        {
          site_id: mainSiteId,
          site_code: 'MAIN',
          site_name: expect.any(String),
          quantity_available: 11,
        },
      ]);
      expect(dialog.body[0].quantity_available).toBe(11);
    });

    it('WHEN another company of the tenant holds stock THEN it is not listed', async () => {
      const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
      const otherCompany = await tenantPrisma.legalEntity.create({
        data: {
          tenant_id: tenant.tenantId,
          name: 'Other GmbH',
          country_iso: 'AT',
        },
        select: { id: true },
      });
      const otherSite = await runWithTenantContext(tenant.tenantId, () =>
        siteService.createSite({
          legalEntityId: otherCompany.id,
          code: 'OTH',
          name: 'Other company site',
        }),
      );
      const bin = await tenantPrisma.storageLocation.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: otherSite.id,
          code: 'BIN-O1',
          name: 'Bin O1',
          type: 'bin',
        },
        select: { id: true },
      });
      await putStock(otherSite.id, bin.id, 7);

      const card = await getOtherSites(await grzOnlyToken()).expect(200);

      expect(card.body).toEqual([]);
    });

    it('WHEN a TECH member asks THEN 403', async () => {
      await getOtherSites(await memberToken('TECH', [grzSiteId])).expect(403);
    });
  });

  describe('return path and acceptance (AUT-3543)', () => {
    function returnLine(
      transferId: string,
      lineId: string,
      reason: string,
      extra: Record<string, unknown> = {},
    ) {
      return postAction(transferId, 'return', {
        expectedVersion: 3,
        idempotencyKey: `aut3543-ret-${reason}`,
        reason,
        lines: [{ id: lineId, returnQty: 2, ...extra }],
      });
    }

    function acceptLine(
      transferId: string,
      lineId: string,
      line: Record<string, unknown>,
      authToken: string = token(),
    ) {
      return postAction(
        transferId,
        'accept-return',
        {
          expectedVersion: 4,
          idempotencyKey: 'aut3543-accept',
          lines: [{ id: lineId, acceptQty: 2, ...line }],
        },
        authToken,
      );
    }

    async function sellableAtMain(): Promise<number> {
      const res = await request(app.getHttpServer())
        .get(
          `/api/inventory/stock-at-site?siteId=${mainSiteId}&itemIds=${catalogItemId}`,
        )
        .set('Authorization', `Bearer ${token()}`)
        .expect(200);
      return Number(res.body[0].quantity_available);
    }

    it('WHEN goods are returned THEN they stay in transit until the source site accepts them', async () => {
      const { transferId, lineId } = await shipMainToGrz(2);

      const returned = await returnLine(
        transferId,
        lineId,
        'WRONG_DELIVERY',
      ).expect(200);

      expect(returned.body.status).toBe('SHIPPED');
      expect(returned.body.lines[0]).toMatchObject({
        returningQty: '2',
        returnedQty: '0',
      });
      expect(await sellableAtMain()).toBe(3);

      const accepted = await acceptLine(transferId, lineId, {
        disposition: 'RESTOCK',
        locationId: mainBinId,
      }).expect(200);

      expect(accepted.body.status).toBe('COMPLETED');
      expect(accepted.body.lines[0]).toMatchObject({
        returningQty: '0',
        returnedQty: '2',
        blockedQty: '0',
      });
      expect(await sellableAtMain()).toBe(5);
    });

    it('WHEN damaged goods are accepted THEN they are held in the blocked location and never available', async () => {
      const { transferId, lineId } = await shipMainToGrz(2);
      await returnLine(transferId, lineId, 'TRANSPORT_DAMAGE').expect(200);

      const refused = await acceptLine(transferId, lineId, {
        disposition: 'RESTOCK',
        locationId: mainBinId,
      }).expect(422);
      expect(refused.body.code).toBe('STOCK_TRANSFER_DAMAGED_MUST_BLOCK');

      const accepted = await acceptLine(transferId, lineId, {
        disposition: 'BLOCKED',
      }).expect(200);

      expect(accepted.body.lines[0].blockedQty).toBe('2');
      expect(await sellableAtMain()).toBe(3);
      const blocked = await createTenantAwarePrisma(
        prisma,
        tenant.tenantId,
      ).inventoryStock.findFirstOrThrow({
        where: {
          catalog_item_id: catalogItemId,
          location: { type: 'blocked', site_id: mainSiteId },
        },
        select: { quantity_on_hand: true },
      });
      expect(Number(blocked.quantity_on_hand)).toBe(2);
    });

    it('WHEN the old source bin is deactivated THEN the return works and another bin can be chosen', async () => {
      const { transferId, lineId } = await shipMainToGrz(2);
      const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
      await tenantPrisma.storageLocation.update({
        where: { id: mainBinId },
        data: { is_active: false },
      });
      const other = await tenantPrisma.storageLocation.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: mainSiteId,
          code: 'BIN-A2',
          name: 'Bin A2',
          type: 'bin',
        },
        select: { id: true },
      });
      await returnLine(transferId, lineId, 'WRONG_DELIVERY').expect(200);

      const refused = await acceptLine(transferId, lineId, {
        disposition: 'RESTOCK',
        locationId: mainBinId,
      }).expect(409);
      expect(refused.body.code).toBe('LOCATION_INACTIVE');

      await acceptLine(transferId, lineId, {
        disposition: 'RESTOCK',
        locationId: other.id,
      }).expect(200);
      expect(await onHandAt(other.id)).toBe(2);
    });

    it('WHEN a wrong part was delivered THEN what was in the parcel is recorded', async () => {
      const { transferId, lineId } = await shipMainToGrz(2);

      const returned = await returnLine(transferId, lineId, 'WRONG_DELIVERY', {
        wrongItemNote: 'OX-204',
      }).expect(200);

      expect(returned.body.lines[0].wrongItemNote).toBe('OX-204');
    });

    it.each([
      ['TECH on both sites', 'TECH' as const, () => [mainSiteId, grzSiteId]],
      ['SALES on the destination only', 'SALES' as const, () => [grzSiteId]],
    ])('WHEN %s accepts a return THEN 403', async (_name, role, sites) => {
      const { transferId, lineId } = await shipMainToGrz(2);
      await returnLine(transferId, lineId, 'WRONG_DELIVERY').expect(200);

      await acceptLine(
        transferId,
        lineId,
        { disposition: 'BLOCKED' },
        await memberToken(role, sites()),
      ).expect(403);
    });
  });

  describe('to-site-only member (AUT-466 review)', () => {
    // A user with membership on GRZ only: receive and return both settle
    // against the MAIN in-transit location, which this caller cannot see.
    async function createGrzOnlyToken(): Promise<string> {
      const unique = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
      const firebaseUid = `e2e-grz-only-${unique}`;
      const email = `grz-only-${unique}@example.com`;
      const user = await prisma.user.create({
        data: {
          firebaseUid,
          email,
          active_tenant_id: tenant.tenantId,
          memberships: {
            create: {
              tenant_id: tenant.tenantId,
              role: 'SALES',
              is_active: true,
            },
          },
        },
        select: { id: true },
      });
      await createTenantAwarePrisma(
        prisma,
        tenant.tenantId,
      ).siteMembership.create({
        data: {
          tenant_id: tenant.tenantId,
          user_id: user.id,
          site_id: grzSiteId,
          is_active: true,
        },
      });
      return authService.createTestToken({
        sub: firebaseUid,
        email,
        tenantId: tenant.tenantId,
        role: 'SALES',
      });
    }

    it('receives a MAIN -> GRZ shipment without from-site membership (200, not 400)', async () => {
      const grzOnlyToken = await createGrzOnlyToken();
      const { transferId, lineId } = await shipMainToGrz(2);

      const received = await receiveLine({
        transferId,
        lineId,
        destLocationId: grzBinId,
        qty: 2,
        idempotencyKey: 'aut466-grz-only-receive',
        authToken: grzOnlyToken,
      }).expect(200);

      expect(received.body.status).toBe('COMPLETED');
      expect(await onHandAt(grzBinId)).toBe(2);
      expect(await onHandAt(mainBinId)).toBe(3);
    });

    it('returns unreceived stock without from-site membership (200, on the way back)', async () => {
      const grzOnlyToken = await createGrzOnlyToken();
      const { transferId, lineId } = await shipMainToGrz(2);

      const returned = await postAction(
        transferId,
        'return',
        {
          expectedVersion: 3,
          idempotencyKey: 'aut466-grz-only-return',
          reason: 'WRONG_DELIVERY',
          lines: [{ id: lineId, returnQty: 2 }],
        },
        grzOnlyToken,
      ).expect(200);

      expect(returned.body.status).toBe('SHIPPED');
      expect(returned.body.lines[0].returningQty).toBe('2');
      expect(returned.body.returnReason).toBe('WRONG_DELIVERY');
      expect(await onHandAt(mainBinId)).toBe(3);
      expect(await onHandAt(grzBinId)).toBe(0);
    });

    it('AUT-1671: shows source-site stock to the source site only, and only until shipping', async () => {
      const grzOnlyToken = await createGrzOnlyToken();
      await seedBinStock(mainSiteId, mainBinId, 5);
      const created = await postTransfer({
        fromSiteId: mainSiteId,
        toSiteId: grzSiteId,
        lines: [{ catalogItemId, requestedQty: 100 }],
      }).expect(201);
      const transferId: string = created.body.id;

      const asSource = await getDetail(transferId).expect(200);
      expect(asSource.body.lines[0]).toMatchObject({
        availableQty: '5',
        availableByBin: [{ locationId: mainBinId, code: 'BIN-A1', qty: '5' }],
      });

      const asDestination = await getDetail(transferId, grzOnlyToken).expect(
        200,
      );
      expect(asDestination.body.lines[0]).toMatchObject({
        availableQty: null,
        availableByBin: null,
      });

      await postAction(transferId, 'approve', {
        expectedVersion: 1,
        lines: [{ id: created.body.lines[0].id, approvedQty: 5 }],
      }).expect(201);
      const approved = await getDetail(transferId).expect(200);
      expect(approved.body.lines[0].availableQty).toBe('5');

      await postAction(transferId, 'ship', {
        expectedVersion: 2,
        lines: [{ id: created.body.lines[0].id, sourceLocationId: mainBinId }],
      }).expect(201);
      const shipped = await getDetail(transferId).expect(200);
      expect(shipped.body.lines[0]).toMatchObject({
        availableQty: null,
        availableByBin: null,
      });

      // Shipped goods sit in the source site's in_transit location; a new request must not count them.
      const second = await postTransfer({
        fromSiteId: mainSiteId,
        toSiteId: grzSiteId,
        lines: [{ catalogItemId, requestedQty: 10 }],
      }).expect(201);
      const secondDetail = await getDetail(second.body.id).expect(200);
      expect(secondDetail.body.lines[0].availableQty).toBe('0');
      expect(secondDetail.body.lines[0].availableByBin).toEqual([]);
    });

    it('AUT-909: hides the source bin code from a to-site-only caller and keeps the destination bin code visible', async () => {
      const grzOnlyToken = await createGrzOnlyToken();
      const { transferId, lineId } = await shipMainToGrz(2);
      await receiveLine({
        transferId,
        lineId,
        destLocationId: grzBinId,
        qty: 2,
        idempotencyKey: 'aut909-grz-only-receive',
        authToken: grzOnlyToken,
      }).expect(200);

      const detail = await getDetail(transferId, grzOnlyToken).expect(200);

      expect(detail.body.lines[0]).toMatchObject({
        sourceLocationId: null,
        fromBinCode: null,
        fromBinName: null,
        toBinCode: 'BIN-G1',
        toBinName: 'Bin G1',
      });
    });
  });

  describe('reservation for the workshop order (AUT-3546)', () => {
    async function seedOrder(
      needed: number,
      status:
        'SCHEDULED' | 'IN_PROGRESS' | 'CANCELLED' | 'INVOICED' = 'IN_PROGRESS',
    ) {
      const db = createTenantAwarePrisma(prisma, tenant.tenantId);
      const vehicle = await db.vehicle.create({
        data: {
          tenant_id: tenant.tenantId,
          make: 'Toyota',
          model: 'Corolla',
          year: 2020,
        },
      });
      const order = await db.workshopOrder.create({
        data: {
          tenant_id: tenant.tenantId,
          order_number: `AUT3546-${randomUUID()}`,
          site_id: grzSiteId,
          vehicle_id: vehicle.id,
          status,
          odometer: 1000,
          fuel_level: 50,
        },
      });
      const task = await db.workshopTask.create({
        data: {
          tenant_id: tenant.tenantId,
          workshop_order_id: order.id,
          title: 'Brakes',
        },
      });
      await db.workshopTaskLineItem.create({
        data: {
          tenant_id: tenant.tenantId,
          workshop_task_id: task.id,
          type: 'PART',
          part_execution_status: 'PENDING_PICK',
          item_no: 'AUT3546',
          description: 'Brake pad set',
          quantity: needed,
          unit_price: 10,
          catalog_item_id: catalogItemId,
        },
      });
      return order;
    }

    async function shipForOrder(workshopOrderId: string, qty: number) {
      const created = await postTransfer({
        fromSiteId: mainSiteId,
        toSiteId: grzSiteId,
        workshopOrderId,
        lines: [
          { catalogItemId, requestedQty: qty, sourceLocationId: mainBinId },
        ],
      }).expect(201);
      const transferId: string = created.body.id;
      const lineId: string = created.body.lines[0].id;
      await postAction(transferId, 'approve', { expectedVersion: 1 }).expect(
        201,
      );
      await postAction(transferId, 'ship', {
        expectedVersion: 2,
        lines: [{ id: lineId }],
      }).expect(201);
      return { transferId, lineId };
    }

    function receive(
      shipment: { transferId: string; lineId: string },
      qty: number,
    ) {
      return receiveLine({
        ...shipment,
        destLocationId: grzBinId,
        qty,
        idempotencyKey: `aut3546-${shipment.transferId}`,
      });
    }

    async function reservedAtGraz() {
      const db = createTenantAwarePrisma(prisma, tenant.tenantId);
      const stock = await db.inventoryStock.findFirstOrThrow({
        where: { catalog_item_id: catalogItemId, location_id: grzBinId },
      });
      const reservations = await db.partsReservation.findMany({
        where: { tenant_id: tenant.tenantId, location_id: grzBinId },
      });
      return {
        onHand: Number(stock.quantity_on_hand),
        reserved: Number(stock.quantity_reserved),
        slices: reservations.map((row) => Number(row.quantity)),
      };
    }

    it('WHEN the part is received THEN only the missing quantity is reserved for the order and the rest stays free', async () => {
      await seedBinStock(mainSiteId, mainBinId, 5);
      const order = await seedOrder(2);
      const shipment = await shipForOrder(order.id, 3);

      const res = await receive(shipment, 3).expect(200);

      expect(res.body.jobReservation).toEqual({
        workshopOrderId: order.id,
        workshopOrderNumber: order.order_number,
        reservedQty: '2',
        skipped: null,
      });
      expect(await reservedAtGraz()).toEqual({
        onHand: 3,
        reserved: 2,
        slices: [2],
      });
      // A replay answers the same and reserves nothing twice.
      const replay = await receive(shipment, 3).expect(200);
      expect(replay.body.jobReservation).toEqual(res.body.jobReservation);
      expect((await reservedAtGraz()).reserved).toBe(2);
    });

    it('WHEN the order is billed or worked on during the receipt THEN the receipt waits without holding site or order', async () => {
      await seedBinStock(mainSiteId, mainBinId, 5);
      const order = await seedOrder(2);
      const shipment = await shipForOrder(order.id, 2);

      const res = await sendWhileWorkHoldsTask(
        {
          prisma,
          tenantPrisma: createTenantAwarePrisma(prisma, tenant.tenantId),
          tenantId: tenant.tenantId,
          workshopOrderId: order.id,
        },
        () => receive(shipment, 2),
      );

      expect(res.status).toBe(200);
      expect(res.body.jobReservation).toMatchObject({
        reservedQty: '2',
        skipped: null,
      });
    });

    it('WHEN a task is added while the receipt waits THEN it answers 409, books nothing, and works on retry', async () => {
      const db = createTenantAwarePrisma(prisma, tenant.tenantId);
      await seedBinStock(mainSiteId, mainBinId, 5);
      const order = await seedOrder(2);
      const shipment = await shipForOrder(order.id, 2);

      const res = await sendWhileWorkHoldsTask(
        {
          prisma,
          tenantPrisma: db,
          tenantId: tenant.tenantId,
          workshopOrderId: order.id,
        },
        () => receive(shipment, 2),
        (tx) =>
          tx.workshopTask.create({
            data: {
              tenant_id: tenant.tenantId,
              workshop_order_id: order.id,
              title: 'Wipers',
            },
          }),
      );

      expect(res.status).toBe(409);
      const transfer = await getDetail(shipment.transferId).expect(200);
      expect(transfer.body.status).toBe('SHIPPED');
      expect(
        await db.partsReservation.count({
          where: { location_id: grzBinId },
        }),
      ).toBe(0);
      await receive(shipment, 2).expect(200);
      expect(await reservedAtGraz()).toEqual({
        onHand: 2,
        reserved: 2,
        slices: [2],
      });
    });

    it('WHEN the order moves to another site while it is worked on THEN the move waits without holding the site', async () => {
      const db = createTenantAwarePrisma(prisma, tenant.tenantId);
      const order = await seedOrder(2, 'SCHEDULED');
      const bay = await db.bay.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: mainSiteId,
          name: `Bay ${randomUUID()}`,
        },
      });

      const res = await sendWhileWorkHoldsTask(
        {
          prisma,
          tenantPrisma: db,
          tenantId: tenant.tenantId,
          workshopOrderId: order.id,
        },
        () =>
          request(app.getHttpServer())
            .patch(`/api/workshop/orders/${order.id}`)
            .set('Authorization', `Bearer ${token()}`)
            .send({ siteId: mainSiteId, bayId: bay.id }),
      );

      expect(res.status).toBe(200);
      expect(
        await db.workshopOrder.findFirstOrThrow({ where: { id: order.id } }),
      ).toMatchObject({ site_id: mainSiteId, bay_id: bay.id });
    });

    it('WHEN the order needs a fraction of a piece THEN the receipt succeeds and only whole pieces are reserved', async () => {
      await seedBinStock(mainSiteId, mainBinId, 5);
      const order = await seedOrder(1.5);
      const shipment = await shipForOrder(order.id, 2);

      const res = await receive(shipment, 2).expect(200);

      expect(res.body.jobReservation).toMatchObject({ reservedQty: '1' });
      expect(await reservedAtGraz()).toEqual({
        onHand: 2,
        reserved: 1,
        slices: [1],
      });
    });

    it.each(['CANCELLED', 'INVOICED'] as const)(
      'WHEN the order is %s at receive THEN nothing is reserved and the answer says so',
      async (status) => {
        await seedBinStock(mainSiteId, mainBinId, 5);
        const order = await seedOrder(2, status);
        const shipment = await shipForOrder(order.id, 2);

        const res = await receive(shipment, 2).expect(200);

        expect(res.body.jobReservation).toMatchObject({
          reservedQty: '0',
          skipped: status,
        });
        expect(await reservedAtGraz()).toEqual({
          onHand: 2,
          reserved: 0,
          slices: [],
        });
      },
    );

    it('WHEN two transfers for one order are received at the same time THEN the shortage is reserved once', async () => {
      await seedBinStock(mainSiteId, mainBinId, 5);
      const order = await seedOrder(2);
      const first = await shipForOrder(order.id, 2);
      const second = await shipForOrder(order.id, 2);

      const results = await Promise.all([
        receive(first, 2),
        receive(second, 2),
      ]);

      expect(results.map((res) => res.status)).toEqual([200, 200]);
      expect(
        results.map((res) => res.body.jobReservation.reservedQty).sort(),
      ).toEqual(['0', '2']);
      expect(await reservedAtGraz()).toEqual({
        onHand: 4,
        reserved: 2,
        slices: [2],
      });
    });

    it('WHEN the list is filtered by workshop order THEN only the transfers of that order come back', async () => {
      await seedBinStock(mainSiteId, mainBinId, 5);
      const order = await seedOrder(1);
      const { transferId } = await shipForOrder(order.id, 1);
      await postTransfer({
        fromSiteId: mainSiteId,
        toSiteId: grzSiteId,
        lines: [{ catalogItemId, requestedQty: 1 }],
      }).expect(201);

      const res = await request(app.getHttpServer())
        .get(`/api/stock-transfers?workshopOrderId=${order.id}`)
        .set('Authorization', `Bearer ${token()}`)
        .expect(200);

      expect(res.body.map((row: { id: string }) => row.id)).toEqual([
        transferId,
      ]);
      expect(res.body[0].jobReservation).toBeNull();
    });
  });

  describe('edit a request and ship part of it (AUT-3553)', () => {
    function patchTransfer(
      transferId: string,
      body: Record<string, unknown>,
      authToken: string = token(),
    ) {
      return request(app.getHttpServer())
        .patch(`/api/stock-transfers/${transferId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send(body);
    }

    function get(path: string) {
      return request(app.getHttpServer())
        .get(`/api/stock-transfers/${path}`)
        .set('Authorization', `Bearer ${token()}`)
        .expect(200);
    }

    async function requested(requestedQty = 5) {
      await seedBinStock(mainSiteId, mainBinId, 10);
      const res = await postTransfer({
        fromSiteId: mainSiteId,
        toSiteId: grzSiteId,
        note: 'old note',
        lines: [{ catalogItemId, requestedQty, sourceLocationId: mainBinId }],
      }).expect(201);
      return res.body as { id: string; lines: Array<{ id: string }> };
    }

    async function approved() {
      const transfer = await requested();
      await postAction(transfer.id, 'approve', { expectedVersion: 1 }).expect(
        201,
      );
      return transfer;
    }

    function ship(
      transfer: { id: string; lines: Array<{ id: string }> },
      line: Record<string, unknown>,
    ) {
      return postAction(transfer.id, 'ship', {
        expectedVersion: 2,
        lines: [{ id: transfer.lines[0].id, ...line }],
      });
    }

    it('WHEN the requester edits a requested transfer THEN quantities, parts and note change and the history names the change', async () => {
      const transfer = await requested();
      const [otherItemId] = await seedStockedItems(1);

      const res = await patchTransfer(transfer.id, {
        expectedVersion: 1,
        lines: [
          { catalogItemId, requestedQty: 4 },
          { catalogItemId: otherItemId, requestedQty: 2 },
        ],
        note: null,
      }).expect(200);

      expect(res.body).toMatchObject({
        status: 'REQUESTED',
        version: 2,
        note: null,
      });
      expect(res.body.lines).toEqual([
        expect.objectContaining({
          id: transfer.lines[0].id,
          requestedQty: '4',
          sourceLocationId: mainBinId,
        }),
        expect.objectContaining({
          catalogItemId: otherItemId,
          requestedQty: '2',
        }),
      ]);
      const history = await get(`${transfer.id}/history`);
      expect(history.body).toContainEqual(
        expect.objectContaining({
          kind: 'CHANGED',
          changedFields: ['note'],
          lines: [
            expect.objectContaining({ quantity: '4', previousQuantity: '5' }),
            expect.objectContaining({ quantity: '2', previousQuantity: '0' }),
          ],
        }),
      );

      const removed = await patchTransfer(transfer.id, {
        expectedVersion: 2,
        lines: [{ catalogItemId: otherItemId, requestedQty: 2 }],
      }).expect(200);
      expect(removed.body.lines).toHaveLength(1);
    });

    it('WHEN someone else than the requester or a mechanic edits THEN 403 and nothing changes', async () => {
      const transfer = await requested();
      const body = {
        expectedVersion: 1,
        lines: [{ catalogItemId, requestedQty: 1 }],
      };

      for (const role of ['ADMIN', 'TECH'] as const) {
        await patchTransfer(
          transfer.id,
          body,
          await memberToken(role, [mainSiteId, grzSiteId]),
        ).expect(403);
      }

      const detail = await get(transfer.id);
      expect(detail.body.version).toBe(1);
    });

    it('WHEN the request is approved, outdated or emptied THEN the edit is refused with a code', async () => {
      const transfer = await requested();
      const lines = [{ catalogItemId, requestedQty: 4 }];

      await patchTransfer(transfer.id, {
        expectedVersion: 1,
        lines: [],
      }).expect(400);
      await patchTransfer(transfer.id, { expectedVersion: 1, lines }).expect(
        200,
      );
      const stale = await postAction(transfer.id, 'approve', {
        expectedVersion: 1,
      }).expect(409);
      expect(stale.body.code).toBe('STOCK_TRANSFER_CHANGED');

      await postAction(transfer.id, 'approve', { expectedVersion: 2 }).expect(
        201,
      );
      const late = await patchTransfer(transfer.id, {
        expectedVersion: 2,
        lines,
      }).expect(409);
      expect(late.body.code).toBe('STOCK_TRANSFER_NOT_EDITABLE');
    });

    it('WHEN approval and edit arrive together THEN one wins and the other gets a coded conflict', async () => {
      const transfer = await requested();

      const results = await Promise.all([
        postAction(transfer.id, 'approve', { expectedVersion: 1 }),
        patchTransfer(transfer.id, {
          expectedVersion: 1,
          lines: [{ catalogItemId, requestedQty: 3 }],
        }),
      ]);

      const [lost] = results.filter((res) => res.status === 409);
      expect(results.filter((res) => res.status < 300)).toHaveLength(1);
      expect([
        'STOCK_TRANSFER_CHANGED',
        'STOCK_TRANSFER_NOT_EDITABLE',
      ]).toContain(lost.body.code);
      const detail = await get(transfer.id);
      expect(detail.body.version).toBe(2);
    });

    it('WHEN 3 of 5 ship and the rest follows later THEN an approved follow-up transfer holds the 2', async () => {
      const transfer = await approved();

      const res = await ship(transfer, { quantity: 3 }).expect(201);

      expect(res.body.lines[0]).toMatchObject({
        approvedQty: '5',
        shippedQty: '3',
      });
      expect(await onHandAt(mainBinId)).toBe(7);
      const history = await get(`${transfer.id}/history`);
      const event = history.body.find(
        (entry: { kind: string }) => entry.kind === 'REMAINDER_LATER',
      );
      const followUp = await get(event.relatedTransfer.id);
      expect(followUp.body).toMatchObject({
        status: 'APPROVED',
        version: 1,
        note: 'old note',
        transferNumber: event.relatedTransfer.number,
      });
      expect(followUp.body.lines[0]).toMatchObject({
        requestedQty: '2',
        approvedQty: '2',
      });
      const followUpHistory = await get(`${followUp.body.id}/history`);
      expect(followUpHistory.body).toContainEqual(
        expect.objectContaining({
          kind: 'FOLLOW_UP_OF',
          relatedTransfer: expect.objectContaining({ id: transfer.id }),
        }),
      );

      await postAction(followUp.body.id, 'ship', {
        expectedVersion: 1,
        lines: [{ id: followUp.body.lines[0].id, sourceLocationId: mainBinId }],
      }).expect(201);
      expect(await onHandAt(mainBinId)).toBe(5);
    });

    it('WHEN the rest is dropped THEN no follow-up exists and receiving the shipped part completes the transfer', async () => {
      const transfer = await approved();
      await ship(transfer, { quantity: 3, remainder: 'DROP' }).expect(201);

      const received = await postAction(transfer.id, 'receive', {
        expectedVersion: 3,
        idempotencyKey: 'aut3553-drop',
        lines: [
          {
            id: transfer.lines[0].id,
            receiveQty: 3,
            destLocationId: grzBinId,
          },
        ],
      }).expect(200);

      expect(received.body.status).toBe('COMPLETED');
      expect((await get('')).body).toHaveLength(1);
      const history = await get(`${transfer.id}/history`);
      expect(history.body).toContainEqual(
        expect.objectContaining({
          kind: 'REMAINDER_DROPPED',
          lines: [expect.objectContaining({ quantity: '2' })],
        }),
      );
    });

    it('WHEN the ship quantity is above the approval or zero everywhere THEN 422 with a code and nothing is booked', async () => {
      const transfer = await approved();

      const above = await ship(transfer, { quantity: 6 }).expect(422);
      expect(above.body.code).toBe('STOCK_TRANSFER_SHIP_QTY_INVALID');
      const nothing = await ship(transfer, { quantity: 0 }).expect(422);
      expect(nothing.body.code).toBe('STOCK_TRANSFER_SHIP_NOTHING_SELECTED');

      expect(await onHandAt(mainBinId)).toBe(10);
    });
  });
});
