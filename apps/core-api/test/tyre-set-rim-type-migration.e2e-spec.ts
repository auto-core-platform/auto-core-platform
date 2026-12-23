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
  'prisma/migrations/20261223110000_aut4164_tyre_rim_type_optional/migration.sql',
);
const updateStatement = readFileSync(MIGRATION_PATH, 'utf8').match(
  /UPDATE\s+"tyre_sets"[\s\S]+?;/,
)?.[0];

describe('AUT-4164 tyre rim type data migration (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenant: TestTenantResult;

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'tyre-rim-type');
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    await teardownTestApp(app);
  });

  it('clears the never-asked default and keeps real and imported answers', async () => {
    const { tenantId } = tenant;
    const db = createTenantAwarePrisma(basePrisma, tenantId);
    const site = await db.site.findFirstOrThrow({
      where: { tenant_id: tenantId, code: 'MAIN' },
    });
    const customer = await db.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Customer',
        last_name: 'Rim',
        type: 'PRIVATE',
      },
    });
    const seed = async (rimType: 'NONE' | 'ALLOY', imported = false) => {
      const set = await db.tyreSet.create({
        data: {
          number: testTyreSetNumber(),
          tenant_id: tenantId,
          site_id: site.id,
          customer_id: customer.id,
          label: 'Rim',
          season: 'WINTER',
          rim_type: rimType,
        },
      });
      if (imported) {
        await db.tyreSetEvent.create({
          data: {
            tenant_id: tenantId,
            tyre_set_id: set.id,
            event_type: 'IMPORT_BASELINE',
            occurred_at: new Date(),
          },
        });
      }
      return set.id;
    };
    const ids = [
      await seed('NONE'),
      await seed('ALLOY'),
      await seed('NONE', true),
    ];

    if (!updateStatement) {
      throw new Error('Could not parse UPDATE statement from migration.sql');
    }
    await basePrisma.$executeRawUnsafe(updateStatement);

    const rows = await Promise.all(
      ids.map((id) =>
        db.tyreSet.findFirstOrThrow({ where: { tenant_id: tenantId, id } }),
      ),
    );
    expect(rows.map((row) => row.rim_type)).toEqual([null, 'ALLOY', 'NONE']);
  });
});
