import { INestApplication } from '@nestjs/common';
import { LegacyDocumentType, MigrationRunStatus } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  runAs,
  type UiAuditSeedContext,
} from '../src/prisma/ui-audit-seed/ui-audit-context.js';
import { viennaDate } from '../src/prisma/ui-audit-seed/ui-audit-dates.js';
import {
  UI_AUDIT_OPEN_ITEM_SPECS,
  UI_AUDIT_PAGED_ITEM_COUNT,
  seedUiAuditLegacyOpenItems,
} from '../src/prisma/ui-audit-seed/ui-audit-legacy-open-items.js';
import type { UiAuditMasterData } from '../src/prisma/ui-audit-seed/ui-audit-master-data.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const CUSTOMER_KEYS = ['huber', 'gruber', 'wagner', 'bau', 'moser'] as const;

/**
 * AUT-1370: the UI audit seed fills /finance/legacy-open-items through the real open-item import
 * apply logic. This suite seeds a fresh tenant and reads the list through the real API.
 */
describe('UI audit seed legacy open items (AUT-1370, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let authService: AuthService;
  let tenant: TestTenantResult;
  let ctx: UiAuditSeedContext;
  let master: Pick<UiAuditMasterData, 'customers'>;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get<PrismaService>(PrismaService);
    authService = app.get<AuthService>(AuthService);
  });

  beforeEach(async () => {
    tenant = await createTestTenant(prisma, 'aut1370');
    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    const main = await tenantPrisma.site.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, code: 'MAIN' },
      select: { id: true },
    });
    const customers = {} as Record<(typeof CUSTOMER_KEYS)[number], string>;
    for (const key of CUSTOMER_KEYS) {
      const created = await tenantPrisma.customer.create({
        data: {
          tenant_id: tenant.tenantId,
          first_name: 'Demo',
          last_name: `Kunde ${key}`,
        },
        select: { id: true },
      });
      customers[key] = created.id;
    }
    master = { customers } as Pick<UiAuditMasterData, 'customers'>;
    ctx = {
      app,
      prisma,
      tenantId: tenant.tenantId,
      sites: { main: main.id, graz: main.id },
      admin: {
        firebaseUid: tenant.firebaseUid,
        email: tenant.email,
        role: tenant.role,
      },
      log: () => undefined,
    };
  });

  afterEach(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId).catch(
      () => undefined,
    );
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  const seed = () =>
    runAs(ctx, ctx.sites.main, () =>
      seedUiAuditLegacyOpenItems(ctx, master as UiAuditMasterData),
    );

  const get = (query = '') =>
    request(app.getHttpServer())
      .get(`/api/finance/legacy-open-items${query}`)
      .set(
        'Authorization',
        `Bearer ${createTestAuthToken(authService, tenant)}`,
      );

  const counts = async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    const where = { tenant_id: tenant.tenantId };
    return {
      jobs: await tenantPrisma.importJob.count({ where }),
      runs: await tenantPrisma.migrationRun.count({ where }),
      documents: await tenantPrisma.legacyDocument.count({
        where: { ...where, doc_type: LegacyDocumentType.OPEN_ITEM },
      }),
    };
  };

  it('lists the seeded snapshot with its as-of date and a second page for one customer', async () => {
    await seed();

    // Settled items (remaining 0.00) are hidden by default (AUT-1363) and shown with includeSettled.
    const first = await get().expect(200);
    expect(first.body.total).toBe(UI_AUDIT_OPEN_ITEM_SPECS.length - 1);
    const withSettled = await get('?includeSettled=true').expect(200);
    expect(withSettled.body.total).toBe(UI_AUDIT_OPEN_ITEM_SPECS.length);
    expect(withSettled.body.total).toBe(64);
    expect(first.body.as_of).toBe(viennaDate(-3));
    expect(first.body.items).toHaveLength(50);

    const moserId = master.customers.moser;
    const page1 = await get(`?customerId=${moserId}&pageSize=50`).expect(200);
    expect(page1.body.total).toBe(UI_AUDIT_PAGED_ITEM_COUNT);
    expect(page1.body.items).toHaveLength(50);
    const page2 = await get(`?customerId=${moserId}&pageSize=50&page=2`).expect(
      200,
    );
    expect(page2.body.items).toHaveLength(UI_AUDIT_PAGED_ITEM_COUNT - 50);
  });

  it('applies the snapshot through the import path: run and job APPLIED, current, tenant set', async () => {
    await seed();
    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);

    const runs = await tenantPrisma.migrationRun.findMany({
      where: { tenant_id: tenant.tenantId },
    });
    expect(runs).toHaveLength(1);
    expect(runs[0].status).toBe(MigrationRunStatus.APPLIED);
    const jobs = await tenantPrisma.importJob.findMany({
      where: { tenant_id: tenant.tenantId },
    });
    expect(jobs).toHaveLength(1);
    expect(jobs[0].status).toBe('APPLIED');
    expect(jobs[0].created_by).not.toBeNull();
    expect(jobs[0].migration_run_id).toBe(runs[0].id);

    const documents = await tenantPrisma.legacyDocument.findMany({
      where: { tenant_id: tenant.tenantId },
    });
    expect(documents).toHaveLength(64);
    expect(
      documents.every(
        (doc) =>
          doc.tenant_id === tenant.tenantId &&
          doc.migration_run_id === runs[0].id &&
          doc.superseded_by_run_id === null,
      ),
    ).toBe(true);
    const rows = await tenantPrisma.importJobRow.findMany({
      where: { tenant_id: tenant.tenantId, import_job_id: jobs[0].id },
    });
    expect(rows).toHaveLength(64);
    expect(rows.every((row) => row.entity_id !== null)).toBe(true);
    const audit = await tenantPrisma.auditLog.count({
      where: {
        tenant_id: tenant.tenantId,
        entity_type: 'ImportJob',
        entity_id: jobs[0].id,
      },
    });
    expect(audit).toBe(2);
  });

  it('adds nothing on a second run', async () => {
    await seed();
    const first = await counts();
    await seed();

    expect(first).toEqual({ jobs: 1, runs: 1, documents: 64 });
    expect(await counts()).toEqual(first);
  });
});
