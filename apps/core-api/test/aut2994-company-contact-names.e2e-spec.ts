import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { CustomerType } from '@prisma/client';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

const MIGRATION_SQL = readFileSync(
  resolve(
    process.cwd(),
    'prisma/migrations/20261227090000_aut2994_company_contact_names/migration.sql',
  ),
  'utf8',
);

// Runs the migration UPDATE over the shared e2e DB: relies on serial execution (jest-e2e maxWorkers: 1).
describe('AUT-2994 company contact name cleanup (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantA: TestTenantResult;
  let tenantB: TestTenantResult;

  const create = (
    tenant: TestTenantResult,
    type: CustomerType,
    company: string | null,
    first: string,
    last: string,
  ) =>
    createTenantAwarePrisma(prisma, tenant.tenantId).customer.create({
      data: {
        tenant_id: tenant.tenantId,
        type,
        company_name: company,
        first_name: first,
        last_name: last,
      },
    });

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    tenantA = await createTestTenant(prisma, 'aut2994-a');
    tenantB = await createTestTenant(prisma, 'aut2994-b');
  });

  afterAll(async () => {
    for (const tenant of [tenantA, tenantB]) {
      await cleanupTestTenantGraph(prisma, tenant.tenantId);
    }
    await teardownTestApp(app);
  });

  it('clears the tripled company name in each tenant and keeps real contact persons', async () => {
    const tripled = [
      await create(tenantA, 'COMPANY', 'Muster KG', 'Muster KG', 'Muster KG'),
      await create(
        tenantB,
        'COMPANY',
        'Beispiel AG ',
        'beispiel ag',
        'Beispiel AG',
      ),
    ];
    const kept = [
      await create(tenantA, 'COMPANY', 'Muster KG', 'Eva', 'Berger'),
      await create(tenantB, 'COMPANY', 'Huber', 'Josef', 'Huber'),
      await create(tenantA, 'PRIVATE', 'Muster KG', 'Muster KG', 'Muster KG'),
    ];

    await prisma.$executeRawUnsafe(MIGRATION_SQL);

    const names = async (rows: { id: string; tenant_id: string }[]) =>
      Promise.all(
        rows.map((row) =>
          createTenantAwarePrisma(
            prisma,
            row.tenant_id,
          ).customer.findFirstOrThrow({
            where: { id: row.id, tenant_id: row.tenant_id },
            select: { first_name: true, last_name: true },
          }),
        ),
      );
    expect(await names(tripled)).toEqual([
      { first_name: '', last_name: '' },
      { first_name: '', last_name: '' },
    ]);
    expect(await names(kept)).toEqual(
      kept.map(({ first_name, last_name }) => ({ first_name, last_name })),
    );
  });
});
