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

type Owner = { tenantId: string; db: PrismaService; siteId: string; customerId: string };

type Seed = {
  plannedSwapOn: Date;
  season?: 'SUMMER' | 'WINTER';
  status?: 'NEW' | 'IN_STORAGE';
  events?: Array<'IMPORT_BASELINE' | 'CHECK_OUT'>;
};

const summerDay = nextOccurrence(3, 1);
const winterDay = nextOccurrence(10, 1);
const customSummerDay = nextOccurrence(4, 15);
const customWinterDay = nextOccurrence(11, 15);
const farAhead = new Date(winterDay);
farAhead.setUTCFullYear(farAhead.getUTCFullYear() + 2);

/** SUMMER sets on the winter day are wrong for a tenant with the default swap days (01.03. / 01.10.). */
const DEFAULT_SEEDS = {
  stored: { plannedSwapOn: winterDay },
  fresh: { plannedSwapOn: winterDay, status: 'NEW' },
  importedCheckedOut: { plannedSwapOn: winterDay, events: ['IMPORT_BASELINE', 'CHECK_OUT'] },
  imported: { plannedSwapOn: winterDay, events: ['IMPORT_BASELINE'] },
  farAhead: { plannedSwapOn: farAhead },
  otherTenantsDay: { plannedSwapOn: customWinterDay },
} satisfies Record<string, Seed>;

/** The second tenant swaps on 15.04. / 15.11. */
const CUSTOM_SEEDS = {
  winter: { plannedSwapOn: customSummerDay, season: 'WINTER' },
  otherTenantsDay: { plannedSwapOn: winterDay },
} satisfies Record<string, Seed>;

describe('AUT-4157 tyre set planned swap data migration (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  const tenants: TestTenantResult[] = [];
  let defaults: Record<keyof typeof DEFAULT_SEEDS, () => Promise<Date | null>>;
  let custom: Record<keyof typeof CUSTOM_SEEDS, () => Promise<Date | null>>;

  async function createOwner(slug: string): Promise<Owner> {
    const tenant = await createTestTenant(basePrisma, slug);
    tenants.push(tenant);
    const { tenantId } = tenant;
    const db = createTenantAwarePrisma(basePrisma, tenantId);
    const site = await db.site.findFirstOrThrow({
      where: { tenant_id: tenantId, code: 'MAIN' },
    });
    const customer = await db.customer.create({
      data: { tenant_id: tenantId, first_name: 'Customer', last_name: 'Swap', type: 'PRIVATE' },
    });
    return { tenantId, db, siteId: site.id, customerId: customer.id };
  }

  /** Creates the set and returns a reader for its current planned swap date. */
  async function seed(owner: Owner, { plannedSwapOn, season = 'SUMMER', status = 'IN_STORAGE', events = [] }: Seed) {
    const { tenantId, db, siteId, customerId } = owner;
    const set = await db.tyreSet.create({
      data: {
        number: testTyreSetNumber(),
        tenant_id: tenantId,
        site_id: siteId,
        customer_id: customerId,
        label: 'Swap fix',
        season,
        status,
        planned_swap_on: plannedSwapOn,
      },
    });
    for (const eventType of events) {
      await db.tyreSetEvent.create({
        data: { tenant_id: tenantId, tyre_set_id: set.id, event_type: eventType, occurred_at: new Date() },
      });
    }
    return async () => {
      const row = await db.tyreSet.findFirstOrThrow({ where: { tenant_id: tenantId, id: set.id } });
      return row.planned_swap_on;
    };
  }

  async function seedAll<K extends string>(owner: Owner, seeds: Record<K, Seed>) {
    const readers = {} as Record<K, () => Promise<Date | null>>;
    for (const key of Object.keys(seeds) as K[]) {
      readers[key] = await seed(owner, seeds[key]);
    }
    return readers;
  }

  async function runMigration(): Promise<void> {
    if (!updateStatement) {
      throw new Error('Could not parse UPDATE statement from migration.sql');
    }
    await basePrisma.$executeRawUnsafe(updateStatement);
  }

  const readAll = () =>
    Promise.all([...Object.values(defaults), ...Object.values(custom)].map((read) => read()));

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const defaultOwner = await createOwner('tyre-swap-fix');
    const customOwner = await createOwner('tyre-swap-fix-custom');
    await customOwner.db.tyreStorageSettings.create({
      data: {
        tenant_id: customOwner.tenantId,
        summer_swap_month: 4,
        summer_swap_day: 15,
        winter_swap_month: 11,
        winter_swap_day: 15,
      },
    });
    defaults = await seedAll(defaultOwner, DEFAULT_SEEDS);
    custom = await seedAll(customOwner, CUSTOM_SEEDS);
    await runMigration();
  });

  afterAll(async () => {
    if (!app) return;
    try {
      for (const tenant of tenants) {
        await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
      }
    } finally {
      await teardownTestApp(app, basePrisma);
    }
  });

  it.each(['stored', 'fresh', 'importedCheckedOut'] as const)(
    'corrects the derived opposite-season date of the %s set',
    async (name) => {
      expect(await defaults[name]()).toEqual(summerDay);
    },
  );

  it('keeps the CSV date of an imported set that was never checked out', async () => {
    expect(await defaults.imported()).toEqual(winterDay);
  });

  it('keeps a date more than a year ahead', async () => {
    expect(await defaults.farAhead()).toEqual(farAhead);
  });

  it("corrects a WINTER set with the tenant's own swap days", async () => {
    expect(await custom.winter()).toEqual(customWinterDay);
  });

  it("keeps dates that are opposite only under another tenant's swap days", async () => {
    expect(await defaults.otherTenantsDay()).toEqual(customWinterDay);
    expect(await custom.otherTenantsDay()).toEqual(winterDay);
  });

  it('changes nothing on a second run', async () => {
    const afterFirstRun = await readAll();

    await runMigration();

    expect(await readAll()).toEqual(afterFirstRun);
  });
});
