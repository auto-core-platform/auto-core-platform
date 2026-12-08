import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createE2eApp } from './helpers/e2e-suite.js';
import { activateTestSite, runInTestSession } from './helpers/role-session.js';
import { AuthService } from '../src/auth/auth.service.js';
import { LedgerService } from '../src/inventory/ledger.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SiteService } from '../src/site/site.service.js';
import { seedInventory } from '../src/prisma/fixtures/inventory.fixture.js';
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

/** AUT-1286: the demo seed books all part stock on default bins, and that stock can be moved. */
describe('Demo seed books stock on bins (AUT-1286, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let token: string;
  let siteId: string;
  let showroomBinId: string;
  let tireBinId: string;
  let partCId: string;
  let seed: () => Promise<unknown>;

  const tenantPrisma = () => createTenantAwarePrisma(prisma, tenant.tenantId);

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    tenant = await createTestTenant(prisma, 'aut1286');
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
    const grz = await runWithTenantContext(tenant.tenantId, () =>
      siteService.createSite({
        legalEntityId: legalEntity.id,
        code: 'GRZ',
        name: 'Graz',
      }),
    );
    await runWithTenantContext(tenant.tenantId, () =>
      siteService.addSiteMembership(grz.id, { userId: user.id }),
    );
    const mainSite = await tenantPrisma().site.findFirstOrThrow({
      where: { id: siteId },
    });
    const revenueGroup = await tenantPrisma().revenueGroup.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'Parts',
        tax_rate: 20,
        account_number: '4000',
        is_default: true,
      },
    });
    const foundation: any = {
      defaultTenant: { id: tenant.tenantId },
      mainSite,
      grzSite: grz,
    };
    const brands: any = [
      { id: 1, name: 'Bosch', isPartManufacturer: true, isVehicleMake: false },
    ];
    // The brand id is only a plain column value in the fixture, so use a real brand row.
    const brand = await tenantPrisma().brand.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'Bosch',
        normalized_name: 'bosch',
        isPartManufacturer: true,
      },
    });
    brands[0].id = brand.id;
    seed = () =>
      seedInventory(
        tenantPrisma(),
        foundation,
        { defaultRevenueGroup: revenueGroup } as any,
        brands,
      );
    await seed();
    await seed(); // a re-run must neither duplicate nor lose stock
    partCId = (
      await tenantPrisma().catalogItem.findFirstOrThrow({
        where: { tenant_id: tenant.tenantId, sku: '06J-115-561-B' },
      })
    ).id;
    showroomBinId = await locationId('WH-VIE-01-BIN-01');
    tireBinId = await locationId('WH-TIRE-01-BIN-01');
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId).catch(
      () => undefined,
    );
    await teardownTestApp(app, prisma);
  });

  const locationId = async (code: string) =>
    (
      await tenantPrisma().storageLocation.findFirstOrThrow({
        where: { tenant_id: tenant.tenantId, code },
      })
    ).id;

  it('keeps every seeded stock and ledger row on a bin, also after a re-run', async () => {
    const stock = await tenantPrisma().inventoryStock.findMany({
      where: { tenant_id: tenant.tenantId },
      include: { location: { select: { type: true } } },
    });
    expect(stock.length).toBeGreaterThan(0);
    expect(stock.every((row) => row.location.type === 'bin')).toBe(true);
    expect(stock.every((row) => Number(row.quantity_reserved) === 0)).toBe(
      true,
    );
    const ledger = await tenantPrisma().inventoryTransaction.findMany({
      where: { tenant_id: tenant.tenantId, reference_id: 'SEED_SCRIPT' },
      include: { location: { select: { type: true } } },
    });
    expect(ledger.length).toBe(stock.length);
    expect(ledger.every((row) => row.location.type === 'bin')).toBe(true);
  });

  it('refuses to move more than the seeded stock and moves nothing', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/inventory/${partCId}/move`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        fromLocationId: showroomBinId,
        toLocationId: tireBinId,
        quantity: 26,
      })
      .expect(422);
    expect(res.body.code).toBe('STOCK_MOVE_INSUFFICIENT_AVAILABLE');
    const source = await tenantPrisma().inventoryStock.findFirstOrThrow({
      where: { catalog_item_id: partCId, location_id: showroomBinId },
    });
    expect(Number(source.quantity_on_hand)).toBe(25);
  });

  it('moves stock a pre-AUT-1286 seed left on a warehouse to its default bin on a re-run', async () => {
    const warehouseId = await locationId('WH-VIE-01');
    const item = await tenantPrisma().catalogItem.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, sku: 'BP-1008-BOS' },
    });
    const binStock = await tenantPrisma().inventoryStock.findFirst({
      where: { catalog_item_id: item.id, location_id: showroomBinId },
    });
    expect(binStock).toBeNull();
    await tenantPrisma().inventoryStock.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        catalog_item_id: item.id,
        location_id: warehouseId,
        quantity_on_hand: 3,
        quantity_reserved: 2,
      },
    });
    await tenantPrisma().inventoryTransaction.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        item_id: item.id,
        location_id: warehouseId,
        quantity: 3,
        type: 'INITIAL_BALANCE',
        reference_id: 'SEED_SCRIPT',
      },
    });

    await seed();

    const onWarehouse = await tenantPrisma().inventoryStock.count({
      where: { location_id: warehouseId },
    });
    expect(onWarehouse).toBe(0);
    const moved = await tenantPrisma().inventoryStock.findFirstOrThrow({
      where: { catalog_item_id: item.id, location_id: showroomBinId },
    });
    expect(Number(moved.quantity_on_hand)).toBe(3);
    expect(Number(moved.quantity_reserved)).toBe(0);
    const net = await tenantPrisma().inventoryTransaction.aggregate({
      where: { item_id: item.id, location_id: warehouseId },
      _sum: { quantity: true },
    });
    expect(Number(net._sum.quantity)).toBe(0);
  });

  it('moves seeded stock to another bin with matching ledger rows', async () => {
    const before = await tenantPrisma().inventoryStock.findFirstOrThrow({
      where: { catalog_item_id: partCId, location_id: showroomBinId },
    });
    expect(Number(before.quantity_on_hand)).toBe(25);

    await request(app.getHttpServer())
      .post(`/api/inventory/${partCId}/move`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        fromLocationId: showroomBinId,
        toLocationId: tireBinId,
        quantity: 10,
      })
      .expect(201);

    const onHand = async (locationId: string) =>
      Number(
        (
          await tenantPrisma().inventoryStock.findFirst({
            where: { catalog_item_id: partCId, location_id: locationId },
          })
        )?.quantity_on_hand ?? 0,
      );
    expect(await onHand(showroomBinId)).toBe(15);
    expect(await onHand(tireBinId)).toBe(10);
    const ledger = app.get(LedgerService);
    const integrity = await runInTestSession(tenant, siteId, async () => [
      await ledger.verifyLedgerIntegrity(partCId, showroomBinId),
      await ledger.verifyLedgerIntegrity(partCId, tireBinId),
    ]);
    expect(integrity).toEqual([true, true]);
  });
});
