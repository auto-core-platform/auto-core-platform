import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { generateNextWorkshopOrderNumber } from '../src/workshop/workshop-intake-number.helpers.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestTenant,
  runWithTenantContext,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const MIGRATION_SQL = readFileSync(
  resolve(
    process.cwd(),
    'prisma/migrations/20261220110000_aut3472_workshop_order_prefix_year/migration.sql',
  ),
  'utf8',
);
const PROBE = 'finance_settings_aut3472_probe';
const UPDATE_STATEMENT = MIGRATION_SQL.slice(
  MIGRATION_SQL.indexOf('UPDATE "finance_settings"'),
).replace('"finance_settings"', `"${PROBE}"`);
const ALL_TIMERS_EXCEPT_DATE = [
  'nextTick',
  'setImmediate',
  'setTimeout',
  'setInterval',
  'clearImmediate',
  'clearTimeout',
  'clearInterval',
  'queueMicrotask',
  'hrtime',
  'performance',
] as const;

describe('AUT-3472 workshop order prefix migration (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    tenant = await createTestTenant(prisma, 'aut3472-mig');
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  afterAll(async () => {
    if (!app) return;
    try {
      await prisma.$executeRawUnsafe(`DROP TABLE IF EXISTS "${PROBE}"`);
      if (tenant) await cleanupTestTenantGraph(prisma, tenant.tenantId);
    } finally {
      await teardownTestApp(app, prisma);
    }
  });

  it('rewrites only WO-<year>- prefixes and takes the year from the old prefix', async () => {
    await prisma.$executeRawUnsafe(`DROP TABLE IF EXISTS "${PROBE}"`);
    await prisma.$executeRawUnsafe(
      `CREATE TABLE "${PROBE}" (id text PRIMARY KEY, workshop_order_prefix text NOT NULL, workshop_order_sequence_year integer NOT NULL DEFAULT 0)`,
    );
    const rows: Array<[string, string]> = [
      ['a', 'WO-2026-'],
      ['b', 'WO-2025-'],
      ['c', 'WA-'],
      ['d', 'WO-SPLIT-'],
      ['e', ''],
      ['f', 'wo-2026-'],
      ['g', 'WO-2026- '],
    ];
    for (const [id, prefix] of rows) {
      await prisma.$executeRawUnsafe(
        `INSERT INTO "${PROBE}" (id, workshop_order_prefix) VALUES ($1, $2)`,
        id,
        prefix,
      );
    }

    await prisma.$executeRawUnsafe(UPDATE_STATEMENT);

    const result = await prisma.$queryRawUnsafe<
      {
        id: string;
        workshop_order_prefix: string;
        workshop_order_sequence_year: number;
      }[]
    >(`SELECT * FROM "${PROBE}" ORDER BY id`);
    expect(
      result.map((r) => [
        r.id,
        r.workshop_order_prefix,
        r.workshop_order_sequence_year,
      ]),
    ).toEqual([
      ['a', 'WO-{YYYY}-', 2026],
      ['b', 'WO-{YYYY}-', 2025],
      ['c', 'WA-', 0],
      ['d', 'WO-SPLIT-', 0],
      ['e', '', 0],
      ['f', 'wo-2026-', 0],
      ['g', 'WO-2026- ', 0],
    ]);
  });

  it('continues the counter within 2026 and starts 2027 at WO-2027-0001', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    await runWithTenantContext(tenant.tenantId, () =>
      tenantPrisma.financeSettings.upsert({
        where: { tenant_id: tenant.tenantId },
        update: {
          workshop_order_prefix: 'WO-{YYYY}-',
          workshop_order_sequence_year: 2026,
          next_workshop_order_number: 42,
        },
        create: {
          tenant_id: tenant.tenantId,
          workshop_order_prefix: 'WO-{YYYY}-',
          workshop_order_sequence_year: 2026,
          next_workshop_order_number: 42,
        },
      }),
    );
    const allocate = (now: string) => {
      jest.useFakeTimers({
        now: new Date(now),
        doNotFake: [...ALL_TIMERS_EXCEPT_DATE],
      });
      return runWithTenantContext(tenant.tenantId, () =>
        generateNextWorkshopOrderNumber(tenantPrisma, tenant.tenantId),
      );
    };

    await expect(allocate('2026-12-20T10:00:00Z')).resolves.toBe(
      'WO-2026-0042',
    );
    await expect(allocate('2026-12-21T10:00:00Z')).resolves.toBe(
      'WO-2026-0043',
    );
    await expect(allocate('2027-01-05T10:00:00Z')).resolves.toBe(
      'WO-2027-0001',
    );
    await expect(allocate('2027-01-06T10:00:00Z')).resolves.toBe(
      'WO-2027-0002',
    );
  });

  it('heals a WO-2026- prefix put back by the old revision: 2026 continues, 2027 restarts', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    await runWithTenantContext(tenant.tenantId, () =>
      tenantPrisma.financeSettings.upsert({
        where: { tenant_id: tenant.tenantId },
        update: {
          workshop_order_prefix: 'WO-2026-',
          workshop_order_sequence_year: 0,
          next_workshop_order_number: 100,
        },
        create: {
          tenant_id: tenant.tenantId,
          workshop_order_prefix: 'WO-2026-',
          workshop_order_sequence_year: 0,
          next_workshop_order_number: 100,
        },
      }),
    );
    const allocate = (now: string) => {
      jest.useFakeTimers({
        now: new Date(now),
        doNotFake: [...ALL_TIMERS_EXCEPT_DATE],
      });
      return runWithTenantContext(tenant.tenantId, () =>
        generateNextWorkshopOrderNumber(tenantPrisma, tenant.tenantId),
      );
    };

    await expect(allocate('2026-12-21T10:00:00Z')).resolves.toBe(
      'WO-2026-0100',
    );
    await expect(allocate('2027-01-05T10:00:00Z')).resolves.toBe(
      'WO-2027-0001',
    );
  });

  it('never resets the counter for a custom fixed prefix', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    await runWithTenantContext(tenant.tenantId, () =>
      tenantPrisma.financeSettings.upsert({
        where: { tenant_id: tenant.tenantId },
        update: {
          workshop_order_prefix: 'WA-',
          workshop_order_sequence_year: 2026,
          next_workshop_order_number: 100,
        },
        create: {
          tenant_id: tenant.tenantId,
          workshop_order_prefix: 'WA-',
          workshop_order_sequence_year: 2026,
          next_workshop_order_number: 100,
        },
      }),
    );
    jest.useFakeTimers({
      now: new Date('2027-01-05T10:00:00Z'),
      doNotFake: [...ALL_TIMERS_EXCEPT_DATE],
    });

    const numbers = await runWithTenantContext(tenant.tenantId, async () => [
      await generateNextWorkshopOrderNumber(tenantPrisma, tenant.tenantId),
      await generateNextWorkshopOrderNumber(tenantPrisma, tenant.tenantId),
    ]);

    expect(numbers).toEqual(['WA-0100', 'WA-0101']);
  });
});
