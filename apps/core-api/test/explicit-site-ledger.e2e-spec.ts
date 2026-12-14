import { createE2eApp } from './helpers/e2e-suite.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { TransactionType } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { runWithExplicitSite } from '../src/common/services/explicit-site.storage.js';
import {
  createScannerCredentials,
  hashScannerCredentials,
} from '../src/integrations/autoscan/scanner-credentials.js';
import type { ScannerOperationContext } from '../src/integrations/autoscan/scanner-request-resolver.service.js';
import {
  createLogContext,
  type ScannerPrincipal,
} from '../src/integrations/autoscan/scanner-principal.js';
import { ScannerSiteRunner } from '../src/integrations/autoscan/scanner-site-runner.service.js';
import { resolveApiKeyPepper } from '../src/public-api/api-keys/api-key-pepper.js';
import { WorkshopPickPartsService } from '../src/workshop/workshop-pick-parts.service.js';
import { LedgerService } from '../src/inventory/ledger.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SiteContextService } from '../src/site/site-context.service.js';
import { SiteService } from '../src/site/site.service.js';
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

describe('runWithExplicitSite and ledger principal (AUT-1185)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ledger: LedgerService;
  let siteContext: SiteContextService;
  let siteService: SiteService;
  let scannerRunner: ScannerSiteRunner;
  let pickService: WorkshopPickPartsService;
  let scannerPrincipal: ScannerPrincipal;
  let scannerContext: ScannerOperationContext;
  let customerId: string;
  let tenant: TestTenantResult;
  let userId: string;
  let mainSiteId: string;
  let siteBId: string;
  let mainBinId: string;
  let siteBBinId: string;
  let itemId: string;

  const inSession = <T>(fn: () => T) =>
    runWithTenantContext(tenant.tenantId, fn, {
      userId: tenant.firebaseUid,
      email: tenant.email,
      activeSiteId: mainSiteId,
    });

  const tenantPrisma = () => createTenantAwarePrisma(prisma, tenant.tenantId);

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    ledger = app.get(LedgerService);
    siteContext = app.get(SiteContextService);
    siteService = app.get(SiteService);
    scannerRunner = app.get(ScannerSiteRunner);
    pickService = app.get(WorkshopPickPartsService);

    tenant = await createTestTenant(prisma, 'aut1185');
    const user = await prisma.user.findFirstOrThrow({
      where: { firebaseUid: tenant.firebaseUid },
    });
    userId = user.id;
    mainSiteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    await prisma.user.update({
      where: { id: userId },
      data: { active_site_id: mainSiteId },
    });

    const legalEntity = await tenantPrisma().legalEntity.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
    });
    const siteB = await runWithTenantContext(tenant.tenantId, () =>
      siteService.createSite({
        legalEntityId: legalEntity.id,
        code: 'SITEB',
        name: 'Site B',
      }),
    );
    await runWithTenantContext(tenant.tenantId, () =>
      siteService.addSiteMembership(siteB.id, { userId }),
    );
    siteBId = siteB.id;

    const bin = (siteId: string, code: string) =>
      tenantPrisma().storageLocation.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: siteId,
          code,
          name: code,
          type: 'bin',
        },
      });
    mainBinId = (await bin(mainSiteId, 'A-BIN')).id;
    siteBBinId = (await bin(siteBId, 'B-BIN')).id;

    const item = await tenantPrisma().catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: 'AUT1185-1',
        name: 'Explicit site part',
        cost_price: 10,
        retail_price: 20,
      },
    });
    itemId = item.id;

    const customer = await tenantPrisma().customer.create({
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
    });
    customerId = customer.id;

    const integrationId = randomUUID();
    const credentials = createScannerCredentials(tenant.tenantId);
    const digests = await hashScannerCredentials(
      integrationId,
      credentials,
      resolveApiKeyPepper()!,
    );
    await tenantPrisma().scannerIntegration.create({
      data: {
        id: integrationId,
        tenant_id: tenant.tenantId,
        name: 'AUT-1185 scanner',
        basic_username: credentials.basicUsername,
        access_key_hash: digests.accessKeyHash,
        token_hash: digests.tokenHash,
        hash_version: digests.hashVersion,
        enabled_modules: ['ARTICLE_STORAGE_INFO'],
      },
    });
    const installation = await tenantPrisma().scannerInstallation.create({
      data: {
        tenant_id: tenant.tenantId,
        integration_id: integrationId,
        installation_id: randomUUID(),
      },
    });
    await tenantPrisma().scannerStorageMapping.create({
      data: {
        tenant_id: tenant.tenantId,
        scanner_installation_id: installation.id,
        storage_code: 'SITE-B',
        site_id: siteBId,
      },
    });
    const link = await tenantPrisma().scannerUserLink.create({
      data: {
        tenant_id: tenant.tenantId,
        integration_id: integrationId,
        scanner_user_id: randomUUID(),
        user_id: userId,
      },
    });
    scannerPrincipal = {
      integrationId,
      tenantId: tenant.tenantId,
      enabledModules: ['ARTICLE_STORAGE_INFO'],
      anonymousReads: false,
      requestBudgetPerMinute: 120,
      startedAt: Date.now(),
      log: createLogContext(),
    };
    scannerContext = {
      installationRowId: installation.id,
      userLinkId: link.id,
      tenantUserId: userId,
      access: null,
    };
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId).catch(
      () => undefined,
    );
    await teardownTestApp(app, prisma);
  });

  const asScanner = <T>(fn: () => T) =>
    runWithTenantContext(tenant.tenantId, fn, {
      userId: `scanner:${scannerPrincipal.integrationId}`,
      email: '',
      role: 'SCANNER',
    });

  const receipt = (locationId: string, reference: string) => ({
    itemId,
    locationId,
    quantity: 2,
    type: TransactionType.PURCHASE_RECEIPT,
    referenceId: reference,
    costBasis: 10,
  });

  it('maps a scanner storage code to site B while the web session stays on A (scenario 1)', async () => {
    await asScanner(() =>
      scannerRunner.runInStorageSite(
        scannerPrincipal,
        scannerContext,
        'SITE-B',
        () => ledger.recordTransactions([receipt(siteBBinId, 'AUT1185-S1')]),
      ),
    );

    const row = await tenantPrisma().inventoryTransaction.findFirstOrThrow({
      where: { reference_id: 'AUT1185-S1' },
    });
    expect(row.site_id).toBe(siteBId);
    expect(row.created_by_user_id).toBe(userId);
    const user = await prisma.user.findFirstOrThrow({ where: { id: userId } });
    expect(user.active_site_id).toBe(mainSiteId);
    expect(scannerPrincipal.log.siteId).toBe(siteBId);
  });

  it('resolves the explicit site for the site context and ledger reads (scenario 4 basis)', async () => {
    const [explicit, session] = await inSession(() =>
      Promise.all([
        runWithExplicitSite(siteBId, () => siteContext.getSiteId()),
        siteContext.getSiteId(),
      ]),
    );
    expect(explicit).toBe(siteBId);
    expect(session).toBe(mainSiteId);
  });

  it('cannot write to another member site without options (scenario 3)', async () => {
    await expect(
      inSession(() =>
        runWithExplicitSite(siteBId, () =>
          ledger.recordTransactions([receipt(mainBinId, 'AUT1185-S3')]),
        ),
      ),
    ).rejects.toThrow(`Location ${mainBinId} not found`);

    const rows = await tenantPrisma().inventoryTransaction.count({
      where: { reference_id: 'AUT1185-S3' },
    });
    expect(rows).toBe(0);
  });

  it('answers a type-3 error and writes nothing without membership on the mapped site (scenario 2)', async () => {
    await tenantPrisma().siteMembership.updateMany({
      where: { user_id: userId, site_id: siteBId },
      data: { is_active: false },
    });
    try {
      await expect(
        asScanner(() =>
          scannerRunner.runInStorageSite(
            scannerPrincipal,
            scannerContext,
            'SITE-B',
            () =>
              ledger.recordTransactions([receipt(siteBBinId, 'AUT1185-S2')]),
          ),
        ),
      ).rejects.toMatchObject({
        code: 'SCANNER_SITE_NOT_ALLOWED',
        soapStatusCode: 'A30906',
      });
      expect(
        await tenantPrisma().inventoryTransaction.count({
          where: { reference_id: 'AUT1185-S2' },
        }),
      ).toBe(0);
    } finally {
      await tenantPrisma().siteMembership.updateMany({
        where: { user_id: userId, site_id: siteBId },
        data: { is_active: true },
      });
    }
  });

  it.each([undefined, '', '  ', 'UNMAPPED'])(
    'answers a type-3 error for the storage code %j with no session fallback',
    async (code) => {
      await expect(
        inSession(() =>
          scannerRunner.runInStorageSite(
            scannerPrincipal,
            scannerContext,
            code,
            () =>
              ledger.recordTransactions([receipt(mainBinId, 'AUT1185-S2B')]),
          ),
        ),
      ).rejects.toMatchObject({
        code: 'SCANNER_STORAGE_UNKNOWN',
        soapStatusCode: 'A30905',
      });
      expect(
        await tenantPrisma().inventoryTransaction.count({
          where: { reference_id: 'AUT1185-S2B' },
        }),
      ).toBe(0);
    },
  );

  it('does not leak the explicit site to a parallel request', async () => {
    const [inB, inMain] = await Promise.all([
      inSession(() =>
        runWithExplicitSite(siteBId, async () => {
          await new Promise((resolve) => setTimeout(resolve, 10));
          return siteContext.listAuthorizedSiteIds();
        }),
      ),
      inSession(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return siteContext.listAuthorizedSiteIds();
      }),
    ]);
    expect(inB).toEqual([siteBId]);
    expect([...inMain].sort()).toEqual([mainSiteId, siteBId].sort());
  });

  async function createPickFixture(siteId: string, binId: string) {
    const authToken = createTestAuthToken(app.get(AuthService), tenant);
    const stamp = randomUUID().slice(0, 8);
    const pickItem = await tenantPrisma().catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: `AUT1185-PICK-${stamp}`,
        name: 'Pick part',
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
    const orderRes = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId: vehicle.id,
        odometer: 50000,
        fuelLevel: 80,
        notes: 'AUT-1185 pick',
      })
      .expect(201);
    const orderId = orderRes.body.id as string;
    const taskRes = await request(app.getHttpServer())
      .post(`/api/workshop/orders/${orderId}/tasks`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ title: 'Pick task' })
      .expect(201);
    if (siteId !== mainSiteId) {
      await tenantPrisma().workshopOrder.update({
        where: { id: orderId },
        data: { site_id: siteId },
      });
    }
    const tote = await tenantPrisma().storageLocation.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        code: `TOTE-${stamp}`,
        name: `Tote ${stamp}`,
        type: 'staging_tote',
      },
    });
    const line = await tenantPrisma().workshopTaskLineItem.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_task_id: taskRes.body.id as string,
        type: 'PART',
        part_execution_status: 'PENDING_PICK',
        item_no: `AUT1185-${stamp}`,
        description: 'Explicit site part',
        quantity: 1,
        unit_price: 20,
        catalog_item_id: pickItem.id,
      },
    });
    await tenantPrisma().partsReservation.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_task_line_item_id: line.id,
        location_id: binId,
        kind: 'ON_HAND',
        quantity: 1,
      },
    });
    await tenantPrisma().inventoryStock.create({
      data: {
        tenant_id: tenant.tenantId,
        catalog_item_id: pickItem.id,
        site_id: siteId,
        location_id: binId,
        quantity_on_hand: 1,
        quantity_reserved: 1,
      },
    });
    return { orderId, lineId: line.id, toteId: tote.id, authToken };
  }

  it('runs a workshop pick in the explicit site while the session is on site A (scenario 4)', async () => {
    const fixture = await createPickFixture(siteBId, siteBBinId);

    const result = await inSession(() =>
      runWithExplicitSite(siteBId, () =>
        pickService.pickParts(fixture.orderId, {
          destinationLocationId: fixture.toteId,
          items: [{ workshopTaskLineItemId: fixture.lineId, quantity: 1 }],
        }),
      ),
    );

    expect(result.stagingLocationId).toBe(fixture.toteId);
    const rows = await tenantPrisma().inventoryTransaction.findMany({
      where: { reference_id: { contains: fixture.orderId } },
    });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.site_id === siteBId)).toBe(true);
    expect(rows.every((row) => row.created_by_user_id === userId)).toBe(true);
  });

  it.each(['purchase receipt', 'workshop pick'])(
    'stamps created_by_user_id from the principal on a web %s (scenario 5)',
    async (flow) => {
      const authToken = createTestAuthToken(app.get(AuthService), tenant);
      let rows: Array<{ created_by_user_id: string | null }>;
      if (flow === 'workshop pick') {
        const fixture = await createPickFixture(mainSiteId, mainBinId);
        const res = await request(app.getHttpServer())
          .post(`/api/workshop/orders/${fixture.orderId}/pick-parts`)
          .set('Authorization', `Bearer ${authToken}`)
          .send({
            destinationLocationId: fixture.toteId,
            items: [{ workshopTaskLineItemId: fixture.lineId, quantity: 1 }],
          })
          .expect(201);
        rows = await tenantPrisma().inventoryTransaction.findMany({
          where: { reference_id: { startsWith: res.body.transferGroupId } },
        });
      } else {
        const vendor = await tenantPrisma().vendor.create({
          data: {
            tenant_id: tenant.tenantId,
            name: 'AUT1185 Vendor',
            email: 'aut1185@vendor.test',
            account_number: `AUT1185-${randomUUID().slice(0, 6)}`,
          },
        });
        const po = await request(app.getHttpServer())
          .post('/api/purchase-orders')
          .set('Authorization', `Bearer ${authToken}`)
          .send({
            vendorId: vendor.id,
            items: [{ catalogItemId: itemId, quantity: 3, unitCost: 10 }],
          })
          .expect(201);
        const received = await request(app.getHttpServer())
          .post(`/api/purchase-orders/${po.body.id}/receive`)
          .set('Authorization', `Bearer ${authToken}`)
          .send({ items: [{ itemId: po.body.items[0].id, quantity: 3 }] })
          .expect(201);
        rows = await tenantPrisma().inventoryTransaction.findMany({
          where: { reference_id: received.body.order_number },
        });
      }
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((row) => row.created_by_user_id === userId)).toBe(true);
    },
  );

  it('keeps the ledger integral for the explicit-site write', async () => {
    const ok = await inSession(() =>
      runWithExplicitSite(siteBId, () =>
        ledger.verifyLedgerIntegrity(itemId, siteBBinId),
      ),
    );
    expect(ok).toBe(true);
  });
});
