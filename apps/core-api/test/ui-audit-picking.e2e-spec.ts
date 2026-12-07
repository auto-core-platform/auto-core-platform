import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SiteService } from '../src/site/site.service.js';
import { InventoryItemMutationsService } from '../src/inventory/inventory-item-mutations.service.js';
import {
  UI_AUDIT_BINS,
  seedUiAuditBins,
} from '../src/prisma/ui-audit-seed/ui-audit-bins.js';
import {
  runAs,
  type UiAuditSeedContext,
} from '../src/prisma/ui-audit-seed/ui-audit-context.js';
import type { UiAuditMasterData } from '../src/prisma/ui-audit-seed/ui-audit-master-data.js';
import { seedUiAuditPicking } from '../src/prisma/ui-audit-seed/ui-audit-picking.js';
import { seedUiAuditWorkshop } from '../src/prisma/ui-audit-seed/ui-audit-workshop.js';
import {
  bootstrapE2eApp,
  deleteDocumentBrandRows,
} from './helpers/e2e-suite.js';
import { createWorkshopVehicle } from './helpers/workshop-invoicing-suite.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const ORDER_KEYS = ['UIA-WO-03', 'UIA-WO-10', 'UIA-WO-11'];
const EXTRA_SKUS = ['OF-1013-CON', 'BP-1014-ZF', 'WB-1034-BOS'];

/**
 * AUT-2059: the UI audit seed makes the pick list testable at MAIN: totes, part stock on bins,
 * open reservations (one line with a Fehlmenge), one fully and one partly staged order, and
 * `quantity_reserved` that matches the reservations. Runs bins, workshop and picking on a fresh tenant.
 */
describe('UI audit seed picking (AUT-2059, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let ctx: UiAuditSeedContext;
  let orderIds: Record<string, string>;
  let token: string;
  const previousSendFlag = process.env.CUSTOMER_ESTIMATE_SEND_ENABLED;

  beforeAll(async () => {
    // The seed runner enables estimate sending; UIA-WO-03 carries a sent estimate.
    process.env.CUSTOMER_ESTIMATE_SEND_ENABLED = 'true';
    ({ app, basePrisma: prisma } = await bootstrapE2eApp());
    tenant = await createTestTenant(prisma, 'aut2059');
    token = createTestAuthToken(app.get(AuthService), tenant);
    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    await seedReadySellerAndAccountingProfile(tenantPrisma, tenant.tenantId);
    const user = await tenantPrisma.user.findFirstOrThrow({
      where: { email: tenant.email },
      select: { id: true },
    });
    const main = await tenantPrisma.site.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, code: 'MAIN' },
      select: { id: true, legal_entity_id: true },
    });
    const siteService = app.get(SiteService);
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

    // What "prisma db seed" provides: warehouses and the catalog parts.
    const warehouses: Record<string, string> = {};
    for (const [siteId, code] of [
      [main.id, 'WH-VIE-01'],
      [grz.id, 'WH-GRZ-01'],
    ] as const) {
      const warehouse = await tenantPrisma.storageLocation.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: siteId,
          code,
          name: `Lager ${code}`,
          type: 'warehouse',
        },
      });
      warehouses[code] = warehouse.id;
    }
    const skus = new Set([
      ...EXTRA_SKUS,
      ...UI_AUDIT_BINS.flatMap((bin) => bin.stock.map((entry) => entry.sku)),
    ]);
    const items: Record<string, string> = {};
    for (const sku of skus) {
      const item = await tenantPrisma.catalogItem.create({
        data: {
          tenant_id: tenant.tenantId,
          sku,
          name: `Teil ${sku}`,
          retail_price: 20,
          cost_price: 10,
        },
      });
      items[sku] = item.id;
    }
    // Stock the db seed books on the warehouse itself, with reserved quantity that has no reservation row.
    await tenantPrisma.inventoryStock.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: main.id,
        catalog_item_id: items['OF-1013-CON'],
        location_id: warehouses['WH-VIE-01'],
        quantity_on_hand: 10,
        quantity_reserved: 2,
      },
    });

    const customer = await tenantPrisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        type: 'PRIVATE',
        first_name: 'Johanna',
        last_name: 'Huber',
        email: `aut2059-${tenant.tenantId}@example.com`,
        address_street: 'Mariahilfer Straße 112',
        address_zip: '1070',
        address_city: 'Wien',
        address_country: 'AT',
      },
    });
    const vehicle = async () => ({
      id: await createWorkshopVehicle(tenantPrisma, customer.id),
      customerId: customer.id,
    });
    const master = {
      vehicles: {
        a4: await vehicle(),
        golf: await vehicle(),
        octavia: await vehicle(),
      },
      bays: { main: [], graz: [] },
    } as unknown as UiAuditMasterData;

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

    // Another Vienna bin holds the same part as the Fehlmenge line, as the purchasing step does.
    const generalBin = await tenantPrisma.storageLocation.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: main.id,
        code: 'WH-VIE-01-GEN',
        name: 'Allgemeines Fach',
        type: 'bin',
        parent_id: warehouses['WH-VIE-01'],
      },
    });
    await runAs(ctx, main.id, () =>
      app
        .get(InventoryItemMutationsService)
        .receiveStock(items['WB-1034-BOS'], {
          locationId: generalBin.id,
          quantity: 6,
        }),
    );

    await runAs(ctx, main.id, () => seedUiAuditBins(ctx));
    ({ orderIds } = await runAs(ctx, main.id, () =>
      seedUiAuditWorkshop(ctx, master, ORDER_KEYS),
    ));
    await seedPicking();
  }, 600_000);

  afterAll(async () => {
    if (previousSendFlag === undefined) {
      delete process.env.CUSTOMER_ESTIMATE_SEND_ENABLED;
    } else {
      process.env.CUSTOMER_ESTIMATE_SEND_ENABLED = previousSendFlag;
    }
    if (tenant) {
      const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
      await deleteDocumentBrandRows(prisma, tenantPrisma, tenant.tenantId);
      await cleanupTestTenantGraph(prisma, tenant.tenantId).catch(
        () => undefined,
      );
    }
    await teardownTestApp(app, prisma);
  });

  /** The tenant extension needs a tenant context for reads outside the HTTP pipeline. */
  function inTenant(body: () => Promise<void>): Promise<void> {
    return runWithTenantContext(tenant.tenantId, body);
  }

  /** The seed runs its steps as the admin at MAIN, like `runUiAuditSeed`. */
  function seedPicking() {
    return runAs(ctx, ctx.sites.main, () => seedUiAuditPicking(ctx, orderIds));
  }

  const scoped = () => createTenantAwarePrisma(prisma, tenant.tenantId);

  function api() {
    return request(app.getHttpServer());
  }

  async function lineOf(orderKey: string, sku: string) {
    return scoped().workshopTaskLineItem.findFirstOrThrow({
      where: {
        tenant_id: tenant.tenantId,
        catalog_item: { sku },
        workshop_task: { workshop_order_id: orderIds[orderKey] },
      },
      include: { parts_reservations: true },
    });
  }

  it('creates 5 staging totes per site', async () => {
    await inTenant(async () => {
      for (const site of ['main', 'graz'] as const) {
        const count = await scoped().storageLocation.count({
          where: {
            tenant_id: tenant.tenantId,
            site_id: ctx.sites[site],
            type: 'staging_tote',
          },
        });
        expect(count).toBe(5);
      }
    });
  });

  it('stocks WO-03/04 parts on MAIN bins', async () => {
    await inTenant(async () => {
      for (const sku of ['OF-1013-CON', 'BP-1014-ZF']) {
        const stocks = await scoped().inventoryStock.findMany({
          where: {
            tenant_id: tenant.tenantId,
            site_id: ctx.sites.main,
            catalog_item: { sku },
            location: { type: 'bin' },
          },
          select: { quantity_on_hand: true },
        });
        expect(stocks.length).toBeGreaterThan(0);
      }
    });
  });

  it('picks UIA-WO-03 into a Vienna tote', async () => {
    await inTenant(async () => {
      const tote = await scoped().storageLocation.findFirstOrThrow({
        where: {
          tenant_id: tenant.tenantId,
          site_id: ctx.sites.main,
          code: 'VIE-TOTE-05',
        },
        select: { id: true },
      });
      const line = await lineOf('UIA-WO-03', 'BP-1014-ZF');
      const response = await api()
        .post(`/api/workshop/orders/${orderIds['UIA-WO-03']}/pick-parts`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          destinationLocationId: tote.id,
          items: [
            {
              workshopTaskLineItemId: line.id,
              quantity: Number(line.quantity),
            },
          ],
        });
      expect(response.status).toBe(201);
    });
  });

  it('keeps a Fehlmenge on UIA-WO-11', async () => {
    await inTenant(async () => {
      const response = await api()
        .get(`/api/workshop/orders/${orderIds['UIA-WO-11']}/pick-availability`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      const line = await lineOf('UIA-WO-11', 'WB-1034-BOS');
      const entry = (
        response.body.lines as {
          workshopTaskLineItemId: string;
          shortage: string;
        }[]
      ).find((candidate) => candidate.workshopTaskLineItemId === line.id);
      expect(Number(entry?.shortage)).toBeGreaterThan(0);
    });
  });

  it('stages WO-10 fully and WO-11 partly', async () => {
    await inTenant(async () => {
      const full = await lineOf('UIA-WO-10', 'OF-1007-MAH');
      expect(full.part_execution_status).toBe('STAGED');
      const partial = await lineOf('UIA-WO-11', 'BP-1026-HEL');
      expect(partial.part_execution_status).toBe('PENDING_PICK');
      const received = partial.parts_reservations.reduce(
        (sum, row) => sum + Number(row.quantity_received),
        0,
      );
      expect(received).toBe(1);
    });
  });

  it('adds a REQUESTED line on UIA-WO-11', async () => {
    await inTenant(async () => {
      const count = await scoped().workshopTaskLineItem.count({
        where: {
          tenant_id: tenant.tenantId,
          part_execution_status: 'REQUESTED',
          workshop_task: { workshop_order_id: orderIds['UIA-WO-11'] },
        },
      });
      expect(count).toBe(1);
    });
  });

  it('matches quantity_reserved to reservations', async () => {
    await inTenant(async () => {
      const stocks = await scoped().inventoryStock.findMany({
        where: { tenant_id: tenant.tenantId },
        select: {
          catalog_item_id: true,
          location_id: true,
          quantity_reserved: true,
          location: { select: { type: true } },
        },
      });
      const reservations = await scoped().partsReservation.findMany({
        where: { tenant_id: tenant.tenantId, status: 'OPEN', kind: 'ON_HAND' },
        select: {
          location_id: true,
          quantity: true,
          quantity_received: true,
          workshop_task_line_item: { select: { catalog_item_id: true } },
        },
      });
      expect(reservations.length).toBeGreaterThan(0);
      for (const stock of stocks) {
        const expected =
          stock.location.type === 'bin'
            ? reservations
                .filter(
                  (row) =>
                    row.location_id === stock.location_id &&
                    row.workshop_task_line_item.catalog_item_id ===
                      stock.catalog_item_id,
                )
                .reduce(
                  (sum, row) =>
                    sum + Number(row.quantity) - Number(row.quantity_received),
                  0,
                )
            : 0;
        expect(Number(stock.quantity_reserved)).toBe(expected);
      }
    });
  });

  it('is idempotent on a second run', async () => {
    await inTenant(async () => {
      const before = await scoped().partsReservation.count({
        where: { tenant_id: tenant.tenantId },
      });
      await seedPicking();
      const after = await scoped().partsReservation.count({
        where: { tenant_id: tenant.tenantId },
      });
      expect(after).toBe(before);
      const partial = await lineOf('UIA-WO-11', 'BP-1026-HEL');
      expect(
        partial.parts_reservations.reduce(
          (sum, row) => sum + Number(row.quantity_received),
          0,
        ),
      ).toBe(1);
    });
  });
});
