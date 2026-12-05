import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import { TransactionType } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { runWithExplicitSite } from '../src/common/services/explicit-site.storage.js';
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
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId).catch(
      () => undefined,
    );
    await teardownTestApp(app, prisma);
  });

  const receipt = (locationId: string, reference: string) => ({
    itemId,
    locationId,
    quantity: 2,
    type: TransactionType.PURCHASE_RECEIPT,
    referenceId: reference,
    costBasis: 10,
  });

  it('writes to the explicit site while the stored active site stays untouched (scenario 1)', async () => {
    await inSession(() =>
      runWithExplicitSite(siteBId, () =>
        ledger.recordTransactions([receipt(siteBBinId, 'AUT1185-S1')]),
      ),
    );

    const row = await tenantPrisma().inventoryTransaction.findFirstOrThrow({
      where: { reference_id: 'AUT1185-S1' },
    });
    expect(row.site_id).toBe(siteBId);
    const user = await prisma.user.findFirstOrThrow({ where: { id: userId } });
    expect(user.active_site_id).toBe(mainSiteId);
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

  it('rejects a site without an active membership (scenario 2)', async () => {
    await tenantPrisma().siteMembership.updateMany({
      where: { user_id: userId, site_id: siteBId },
      data: { is_active: false },
    });
    try {
      await expect(
        inSession(() =>
          runWithExplicitSite(siteBId, () =>
            ledger.recordTransactions([receipt(siteBBinId, 'AUT1185-S2')]),
          ),
        ),
      ).rejects.toThrow(`Location ${siteBBinId} not found`);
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

  it('stamps created_by_user_id from the principal on a web purchase receipt (scenario 5)', async () => {
    const authToken = createTestAuthToken(app.get(AuthService), tenant);
    const vendor = await tenantPrisma().vendor.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'AUT1185 Vendor',
        email: 'aut1185@vendor.test',
        account_number: 'AUT1185',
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

    const rows = await tenantPrisma().inventoryTransaction.findMany({
      where: { reference_id: received.body.order_number },
    });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.created_by_user_id === userId)).toBe(true);
  });

  it('keeps the ledger integral for the explicit-site write', async () => {
    const ok = await inSession(() =>
      runWithExplicitSite(siteBId, () =>
        ledger.verifyLedgerIntegrity(itemId, siteBBinId),
      ),
    );
    expect(ok).toBe(true);
  });
});
