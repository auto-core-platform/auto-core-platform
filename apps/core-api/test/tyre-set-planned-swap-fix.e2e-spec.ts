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
  type Owner = {
    tenantId: string;
    db: PrismaService;
    siteId: string;
    customerId: string;
  };
  let owner: Owner;
  let other: TestTenantResult;
  let otherOwner: Owner;

  const summerDay = nextOccurrence(3, 1);
  const winterDay = nextOccurrence(10, 1);

  async function createOwner(result: TestTenantResult): Promise<Owner> {
    const { tenantId } = result;
    const db = createTenantAwarePrisma(basePrisma, tenantId);
    const site = await db.site.findFirstOrThrow({
      where: { tenant_id: tenantId, code: 'MAIN' },
    });
    const customer = await db.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Customer',
        last_name: 'Swap',
        type: 'PRIVATE',
      },
    });
    return { tenantId, db, siteId: site.id, customerId: customer.id };
  }

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'tyre-swap-fix');
    owner = await createOwner(tenant);
    other = await createTestTenant(basePrisma, 'tyre-swap-fix-custom');
    otherOwner = await createOwner(other);
    await otherOwner.db.tyreStorageSettings.create({
      data: {
        tenant_id: other.tenantId,
        summer_swap_month: 4,
        summer_swap_day: 15,
        winter_swap_month: 11,
        winter_swap_day: 15,
      },
    });
  });

  afterAll(async () => {
    if (!app) return;
    try {
      if (tenant) await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
      if (other) await cleanupTestTenantGraph(basePrisma, other.tenantId);
    } finally {
      await teardownTestApp(app, basePrisma);
    }
  });

  async function createSet(
    status: 'NEW' | 'IN_STORAGE',
    plannedSwapOn: Date,
    events: Array<'IMPORT_BASELINE' | 'CHECK_OUT'> = [],
    season: 'SUMMER' | 'WINTER' = 'SUMMER',
    by: Owner = owner,
  ): Promise<string> {
    const set = await by.db.tyreSet.create({
      data: {
        number: testTyreSetNumber(),
        tenant_id: by.tenantId,
        site_id: by.siteId,
        customer_id: by.customerId,
        label: 'Swap fix',
        season,
        status,
        planned_swap_on: plannedSwapOn,
      },
    });
    for (const eventType of events) {
      await by.db.tyreSetEvent.create({
        data: {
          tenant_id: by.tenantId,
          tyre_set_id: set.id,
          event_type: eventType,
          occurred_at: new Date(),
        },
      });
    }
    return set.id;
  }

  async function plannedOf(
    id: string,
    by: Owner = owner,
  ): Promise<Date | null | undefined> {
    const set = await by.db.tyreSet.findFirst({
      where: { tenant_id: by.tenantId, id },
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

  it("applies each tenant's own swap days to both seasons", async () => {
    if (!updateStatement) {
      throw new Error('Could not parse UPDATE statement from migration.sql');
    }
    const customSummerDay = nextOccurrence(4, 15);
    const customWinterDay = nextOccurrence(11, 15);

    const winter = await createSet(
      'IN_STORAGE',
      customSummerDay,
      [],
      'WINTER',
      otherOwner,
    );
    // The default tenant's winter day is not an opposite day for this tenant.
    const otherDay = await createSet(
      'IN_STORAGE',
      winterDay,
      [],
      'SUMMER',
      otherOwner,
    );
    // ...and the custom winter day is not one for the default tenant.
    const defaultTenant = await createSet('IN_STORAGE', customWinterDay);

    await basePrisma.$executeRawUnsafe(updateStatement);

    expect(await plannedOf(winter, otherOwner)).toEqual(customWinterDay);
    expect(await plannedOf(otherDay, otherOwner)).toEqual(winterDay);
    expect(await plannedOf(defaultTenant)).toEqual(customWinterDay);
  });
});
