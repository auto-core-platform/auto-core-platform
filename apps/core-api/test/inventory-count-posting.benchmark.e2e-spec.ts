import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { enableLegacyMigrationPurgeFlag } from '../src/prisma/fixtures/legacy-migration-purge-flag.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  BENCHMARK_DIFFERENCE_LINES,
  seedInventoryCountBenchmark,
} from './fixtures/inventory-count-benchmark.fixture.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

// Nightly / manual performance benchmark, excluded from PR e2e runs by
// testPathIgnorePatterns in test/jest-e2e.json. Run with
// `npm run test:e2e:benchmark --workspace=core-api`.
describe('Inventory count posting benchmark (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let testTenant: Awaited<ReturnType<typeof createTestTenant>>;
  let tenantPrisma: PrismaService;
  let adminToken: string;
  let countId: string;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const authService = app.get(AuthService);

    testTenant = await createTestTenant(prisma, 'ic-post-bench');
    tenantPrisma = createTenantAwarePrisma(prisma, testTenant.tenantId);
    adminToken = createTestAuthToken(authService, testTenant);
    const siteId = await resolveTestMainSiteId(prisma, testTenant.tenantId);
    const user = await runWithTenantContext(testTenant.tenantId, () =>
      prisma.user.findUniqueOrThrow({
        where: { firebaseUid: testTenant.firebaseUid },
        select: { id: true },
      }),
    );

    countId = await seedInventoryCountBenchmark(
      tenantPrisma,
      testTenant.tenantId,
      siteId,
      user.id,
    );
  }, 120_000);

  afterAll(async () => {
    if (testTenant) {
      await runWithTenantContext(testTenant.tenantId, () =>
        prisma.$transaction(
          async (tx) => {
            await enableLegacyMigrationPurgeFlag(tx);
            await tx.inventoryCountEntry.deleteMany({
              where: { tenant_id: testTenant.tenantId },
            });
            await tx.inventoryCountLine.deleteMany({
              where: { tenant_id: testTenant.tenantId },
            });
            await tx.inventoryCount.deleteMany({
              where: { tenant_id: testTenant.tenantId },
            });
            await tx.inventoryTransaction.deleteMany({
              where: {
                tenant_id: testTenant.tenantId,
                reversal_of_transaction_id: { not: null },
              },
            });
            await tx.inventoryTransaction.deleteMany({
              where: { tenant_id: testTenant.tenantId },
            });
            await tx.inventoryStock.deleteMany({
              where: { tenant_id: testTenant.tenantId },
            });
            await tx.inventoryValuation.deleteMany({
              where: { tenant_id: testTenant.tenantId },
            });
            await tx.catalogItem.deleteMany({
              where: { tenant_id: testTenant.tenantId },
            });
          },
          { timeout: 60_000 },
        ),
      );
      await cleanupTestTenantGraph(prisma, testTenant.tenantId);
    }
    await teardownTestApp(app, prisma);
  }, 120_000);

  it('posts 10,000 lines with 1,000 differences via API in under 10 seconds', async () => {
    const startTime = Date.now();

    const res = await request(app.getHttpServer())
      .post(`/api/inventory-counts/${countId}/post`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const elapsedMs = Date.now() - startTime;
    console.log(
      `[AUT-3154 benchmark] 10,000 lines (1,000 diffs) posted in ${elapsedMs} ms`,
    );

    expect(elapsedMs).toBeLessThan(10_000);
    expect(res.body.status).toBe('POSTED');

    const adjustmentCount = await tenantPrisma.inventoryTransaction.count({
      where: { type: 'ADJUSTMENT' },
    });
    expect(adjustmentCount).toBe(BENCHMARK_DIFFERENCE_LINES);
  }, 120_000);
});
