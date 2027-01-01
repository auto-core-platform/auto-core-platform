import { AuthService } from '../../src/auth/auth.service.js';
import { setupBackgroundImportSuite } from '../helpers/background-import-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from '../tenant-test-utils.js';

/** Setup of `part-history-import.benchmark.e2e-spec.ts`: 100,000 month rows of 2,778 parts. */
const ROWS = 100_000;
const PARTS = 2_778;
const MONTHS = 36;
const BATCH_ROWS = 500;
/** 2,000 rows; the whole apply would not fit into the time of the nightly job. */
const APPLY_CALLS = 40;
const OPENING_DAY = '2026-12-31';
const SETUP_TIMEOUT_MS = 600_000;

const skuOf = (index: number) => `HIST-${String(index).padStart(5, '0')}`;

/** Every part with the 36 months up to the opening. */
function monthRows(): string[][] {
  return Array.from({ length: ROWS }, (_, index) => {
    const month = new Date(Date.UTC(2024, index % MONTHS, 1));
    return [
      skuOf(Math.floor(index / MONTHS)),
      'MAIN',
      month.toISOString().slice(0, 7),
      String((index % 9) + 1),
    ];
  });
}

export function setupPartHistoryImportBenchmark() {
  const background = setupBackgroundImportSuite({
    // The default byte limit, so that only the row limit can send the file to the background.
    IMPORT_SYNC_MAX_FILE_BYTES: null,
    IMPORT_WORKER_BATCH_SIZE: String(BATCH_ROWS),
  });
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;

  beforeAll(async () => {
    tenant = await createTestTenant(background.prisma, 'part-history-bench');
    const { tenantId } = tenant;
    const prisma = createTenantAwarePrisma(background.prisma, tenantId);
    const siteId = await resolveTestMainSiteId(background.prisma, tenantId);
    await prisma.catalogItem.createMany({
      data: Array.from({ length: PARTS }, (_, index) => ({
        tenant_id: tenantId,
        sku: skuOf(index),
        name: `Part ${index}`,
        unit: 'pcs',
        retail_price: 10,
      })),
    });
    const part = await prisma.catalogItem.findFirstOrThrow({
      where: { tenant_id: tenantId, sku: skuOf(0) },
    });
    const bin = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        code: 'BENCH-1',
        name: 'Bench 1',
        type: 'bin',
      },
    });
    await prisma.inventoryTransaction.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        item_id: part.id,
        location_id: bin.id,
        quantity: 1,
        type: 'INITIAL_BALANCE',
        reference_id: `migration-opening:${OPENING_DAY}`,
      },
    });
  }, SETUP_TIMEOUT_MS);

  afterAll(async () => {
    const { tenantId } = tenant;
    // Raw and first: one audited delete of 100,000 rows outlives its transaction.
    await background.prisma
      .$executeRaw`DELETE FROM import_job_rows WHERE tenant_id = ${tenantId}`;
    await background.prisma
      .$executeRaw`DELETE FROM catalog_item_monthly_history WHERE tenant_id = ${tenantId}`;
    await cleanupTestTenantGraph(background.prisma, tenantId);
    await background.close();
  }, SETUP_TIMEOUT_MS);

  /** The whole dry run, then the first apply calls of the same job. */
  async function run() {
    const token = createTestAuthToken(background.app.get(AuthService), tenant);
    const prisma = createTenantAwarePrisma(background.prisma, tenant.tenantId);
    const started = performance.now();
    const jobId = await background.dryRun(tenant, token, {
      entityType: 'PART_SITE_MONTHLY_QUANTITY',
      sourceSystem: 'legacy-dms',
      headers: ['part_number', 'site_code', 'month', 'quantity'],
      rows: monthRows(),
    });
    const planned = performance.now();
    const dryRunCalls = background.workerCalls.count;
    const job = await prisma.importJob.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, id: jobId },
    });
    await background.apply(tenant, token, jobId, APPLY_CALLS);
    const applied = performance.now();
    return {
      totals: job.totals_json,
      dryRunCalls,
      dryRunMs: Math.round(planned - started),
      applyMs: Math.round(applied - planned),
      longestCallMs: background.workerCalls.longestMs,
      storedMonths: await prisma.catalogItemMonthlyHistory.count({
        where: { tenant_id: tenant.tenantId },
      }),
    };
  }

  return { run, rows: ROWS, minDryRunCalls: ROWS / BATCH_ROWS };
}
