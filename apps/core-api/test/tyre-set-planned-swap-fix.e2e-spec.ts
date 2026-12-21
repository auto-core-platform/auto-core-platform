import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import { testTyreSetNumber } from './tyre-set-number-fixture.js';

const MIGRATION_PATH = resolve(
  process.cwd(),
  'prisma/migrations/20261220140000_aut4157_fix_tyre_set_planned_swap_on/migration.sql',
);
const updateStatement = readFileSync(MIGRATION_PATH, 'utf8').match(
  /UPDATE\s+"tyre_sets"[\s\S]+?;/,
)?.[0];

/** Next occurrence of the month/day from today (UTC), as the migration and the API derive it. */
function nextOccurrence(month: number, day: number): Date {
  const now = new Date();
  const today = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  const candidate = Date.UTC(now.getUTCFullYear(), month - 1, day);
  return new Date(
    candidate >= today
      ? candidate
      : Date.UTC(now.getUTCFullYear() + 1, month - 1, day),
  );
}

describe('AUT-4157 tyre set planned swap data migration (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenant: TestTenantResult;
  let prisma: PrismaService;
  let siteId: string;
  let customerId: string;

  const summerDay = nextOccurrence(3, 1);
  const winterDay = nextOccurrence(10, 1);

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'tyre-swap-fix');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    const site = await prisma.site.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, code: 'MAIN' },
    });
    siteId = site.id;
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: 'Customer',
        last_name: 'Swap',
        type: 'PRIVATE',
      },
    });
    customerId = customer.id;
  });

  afterAll(async () => {
    if (!app) return;
    try {
      if (tenant) await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    } finally {
      await teardownTestApp(app, basePrisma);
    }
  });

  async function createSet(
    status: 'NEW' | 'IN_STORAGE',
    plannedSwapOn: Date,
    events: Array<'IMPORT_BASELINE' | 'CHECK_OUT'> = [],
  ): Promise<string> {
    const set = await prisma.tyreSet.create({
      data: {
        number: testTyreSetNumber(),
        tenant_id: tenant.tenantId,
        site_id: siteId,
        customer_id: customerId,
        label: 'Swap fix',
        season: 'SUMMER',
        status,
        planned_swap_on: plannedSwapOn,
      },
    });
    for (const eventType of events) {
      await prisma.tyreSetEvent.create({
        data: {
          tenant_id: tenant.tenantId,
          tyre_set_id: set.id,
          event_type: eventType,
          occurred_at: new Date(),
        },
      });
    }
    return set.id;
  }

  async function plannedOf(id: string): Promise<Date | null | undefined> {
    const set = await prisma.tyreSet.findFirst({
      where: { tenant_id: tenant.tenantId, id },
    });
    return set?.planned_swap_on;
  }

  it('fixes derived opposite-season dates and leaves possibly user-entered dates alone', async () => {
    if (!updateStatement) {
      throw new Error('Could not parse UPDATE statement from migration.sql');
    }
    const farFuture = new Date(winterDay);
    farFuture.setUTCFullYear(farFuture.getUTCFullYear() + 2);

    const stored = await createSet('IN_STORAGE', winterDay);
    const fresh = await createSet('NEW', winterDay);
    const importedCheckedOut = await createSet('IN_STORAGE', winterDay, [
      'IMPORT_BASELINE',
      'CHECK_OUT',
    ]);
    const imported = await createSet('IN_STORAGE', winterDay, [
      'IMPORT_BASELINE',
    ]);
    const chosenFarAhead = await createSet('IN_STORAGE', farFuture);

    await basePrisma.$executeRawUnsafe(updateStatement);
    await basePrisma.$executeRawUnsafe(updateStatement);

    expect(await plannedOf(stored)).toEqual(summerDay);
    expect(await plannedOf(fresh)).toEqual(summerDay);
    expect(await plannedOf(importedCheckedOut)).toEqual(summerDay);
    expect(await plannedOf(imported)).toEqual(winterDay);
    expect(await plannedOf(chosenFarAhead)).toEqual(farFuture);
  });
});
