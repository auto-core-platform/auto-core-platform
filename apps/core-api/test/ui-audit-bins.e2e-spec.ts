import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SiteService } from '../src/site/site.service.js';
import {
  UI_AUDIT_BINS,
  seedUiAuditBins,
} from '../src/prisma/ui-audit-seed/ui-audit-bins.js';
import type { UiAuditSeedContext } from '../src/prisma/ui-audit-seed/ui-audit-context.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/**
 * AUT-1273: the UI audit seed gives MAIN and GRZ stocked bins so that /stock-transfers can create
 * and complete a transfer. This suite seeds the bins on a fresh tenant (with the warehouses and
 * parts "prisma db seed" provides) and runs a transfer through the real API in both directions.
 */
describe('UI audit seed bins (AUT-1273, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let authService: AuthService;
  let siteService: SiteService;

  let tenant: TestTenantResult;
  let ctx: UiAuditSeedContext;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get<PrismaService>(PrismaService);
    authService = app.get<AuthService>(AuthService);
    siteService = app.get<SiteService>(SiteService);
  });

  beforeEach(async () => {
    tenant = await createTestTenant(prisma, 'aut1273');
    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    const user = await tenantPrisma.user.findFirstOrThrow({
      where: { email: tenant.email },
      select: { id: true },
    });
    const main = await tenantPrisma.site.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, code: 'MAIN' },
      select: { id: true, legal_entity_id: true },
    });
    const grz = await runWithTenantContext(tenant.tenantId, () =>
      siteService.createSite({
        legalEntityId: main.legal_entity_id,
        code: 'GRZ',
        name: 'Graz Workshop',
      }),
    );
    await runWithTenantContext(tenant.tenantId, () =>
      siteService.addSiteMembership(grz.id, { userId: user.id }),
    );

    // What "prisma db seed" provides: one warehouse per site and the catalog parts.
    for (const [siteId, code] of [
      [main.id, 'WH-VIE-01'],
      [grz.id, 'WH-GRZ-01'],
    ] as const) {
      await tenantPrisma.storageLocation.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: siteId,
          code,
          name: `Lager ${code}`,
          type: 'warehouse',
        },
      });
    }
    const skus = new Set(
      UI_AUDIT_BINS.flatMap((bin) => bin.stock.map((entry) => entry.sku)),
    );
    for (const sku of skus) {
      await tenantPrisma.catalogItem.create({
        data: {
          tenant_id: tenant.tenantId,
          sku,
          name: `Teil ${sku}`,
          retail_price: 20,
          cost_price: 10,
        },
      });
    }

    ctx = {
      app,
      prisma,
      tenantId: tenant.tenantId,
      sites: { main: main.id, graz: grz.id },
      admin: {
        firebaseUid: tenant.firebaseUid,
        email: tenant.email,
        role: tenant.role,
      },
      log: () => undefined,
    };
  });

  afterEach(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId).catch(
      () => undefined,
    );
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  const token = () => createTestAuthToken(authService, tenant);

  async function binId(code: string): Promise<string> {
    const bin = await createTenantAwarePrisma(
      prisma,
      tenant.tenantId,
    ).storageLocation.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, code },
      select: { id: true },
    });
    return bin.id;
  }

  async function itemId(sku: string): Promise<string> {
    const item = await createTenantAwarePrisma(
      prisma,
      tenant.tenantId,
    ).catalogItem.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, sku },
      select: { id: true },
    });
    return item.id;
  }

  async function onHand(locationId: string, sku: string): Promise<number> {
    const stock = await createTenantAwarePrisma(
      prisma,
      tenant.tenantId,
    ).inventoryStock.findFirst({
      where: {
        tenant_id: tenant.tenantId,
        location_id: locationId,
        catalog_item: { sku },
      },
      select: { quantity_on_hand: true },
    });
    return Number(stock?.quantity_on_hand ?? 0);
  }

  async function stockSnapshot() {
    return createTenantAwarePrisma(
      prisma,
      tenant.tenantId,
    ).inventoryStock.findMany({
      where: { tenant_id: tenant.tenantId },
      select: {
        location_id: true,
        catalog_item_id: true,
        quantity_on_hand: true,
      },
      orderBy: [{ location_id: 'asc' }, { catalog_item_id: 'asc' }],
    });
  }

  function post(path: string, body: Record<string, unknown>) {
    return request(app.getHttpServer())
      .post(`/api/stock-transfers${path}`)
      .set('Authorization', `Bearer ${token()}`)
      .send(body);
  }

  /** Requests, approves, ships and receives a one-line transfer; returns the final status. */
  async function transfer(move: {
    fromSiteId: string;
    toSiteId: string;
    sku: string;
    qty: number;
    fromBinId: string;
    toBinId: string;
    idempotencyKey: string;
  }): Promise<string> {
    const created = await post('', {
      fromSiteId: move.fromSiteId,
      toSiteId: move.toSiteId,
      lines: [
        {
          catalogItemId: await itemId(move.sku),
          requestedQty: move.qty,
          sourceLocationId: move.fromBinId,
        },
      ],
    }).expect(201);
    const transferId: string = created.body.id;
    const lineId: string = created.body.lines[0].id;
    await post(`/${transferId}/approve`, { expectedVersion: 1 }).expect(201);
    await post(`/${transferId}/ship`, {
      expectedVersion: 2,
      lines: [{ id: lineId }],
    }).expect(201);
    const received = await post(`/${transferId}/receive`, {
      expectedVersion: 3,
      idempotencyKey: move.idempotencyKey,
      lines: [
        { id: lineId, receiveQty: move.qty, destLocationId: move.toBinId },
      ],
    }).expect(200);
    return received.body.status;
  }

  it('seeds the stocked bins once; a second run books nothing', async () => {
    await seedUiAuditBins(ctx);
    const first = await stockSnapshot();
    await seedUiAuditBins(ctx);

    const bins = await createTenantAwarePrisma(
      prisma,
      tenant.tenantId,
    ).storageLocation.count({
      where: { tenant_id: tenant.tenantId, type: 'bin' },
    });
    expect(bins).toBe(UI_AUDIT_BINS.length);
    expect(first).toHaveLength(
      UI_AUDIT_BINS.reduce((sum, bin) => sum + bin.stock.length, 0),
    );
    expect(await stockSnapshot()).toEqual(first);
    expect(await onHand(await binId('WH-VIE-01-A01'), 'OF-1007-MAH')).toBe(8);
  });

  it('creates and completes a MAIN -> GRZ transfer between the seeded bins', async () => {
    await seedUiAuditBins(ctx);
    const fromBinId = await binId('WH-VIE-01-A01');
    const toBinId = await binId('WH-GRZ-01-A01');

    const status = await transfer({
      fromSiteId: ctx.sites.main,
      toSiteId: ctx.sites.graz,
      sku: 'OF-1007-MAH',
      qty: 3,
      fromBinId,
      toBinId,
      idempotencyKey: 'aut1273-main-grz',
    });

    expect(status).toBe('COMPLETED');
    expect(await onHand(fromBinId, 'OF-1007-MAH')).toBe(5);
    expect(await onHand(toBinId, 'OF-1007-MAH')).toBe(8);
  });

  it('creates and completes a GRZ -> MAIN transfer between the seeded bins', async () => {
    await seedUiAuditBins(ctx);
    const fromBinId = await binId('WH-GRZ-01-A02');
    const toBinId = await binId('WH-VIE-01-A01');

    const status = await transfer({
      fromSiteId: ctx.sites.graz,
      toSiteId: ctx.sites.main,
      sku: 'BP-1026-HEL',
      qty: 2,
      fromBinId,
      toBinId,
      idempotencyKey: 'aut1273-grz-main',
    });

    expect(status).toBe('COMPLETED');
    expect(await onHand(fromBinId, 'BP-1026-HEL')).toBe(2);
    expect(await onHand(toBinId, 'BP-1026-HEL')).toBe(8);
  });
});
