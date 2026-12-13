import { jest } from '@jest/globals';
import { INestApplication } from '@nestjs/common';
import { InventoryCountScope, InventoryCountStatus } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { stubFirebaseAdminAuthForCustomClaimsE2e } from './helpers/firebase-auth-e2e-mocks.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const COUNTS = '/api/inventory-counts';
const COUNT = '/api/inventory-counts/capped-count';

describe('Inventory count cursor list (AUT-2135 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let otherTenant: TestTenantResult;
  let siteId: string;
  let bearer: string;
  let scopeContext: string;
  let seq = 0;

  beforeAll(async () => {
    stubFirebaseAdminAuthForCustomClaimsE2e();
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'count-cursor');
    otherTenant = await createTestTenant(basePrisma, 'count-cursor-other');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    bearer = `Bearer ${createTestAuthToken(app.get(AuthService), tenant, {
      auth_time: 1_700_000_000,
    })}`;
    const handshake = await request(app.getHttpServer())
      .post('/api/auth/scope-context')
      .set('Authorization', bearer)
      .expect(200);
    scopeContext = handshake.body.scopeContext as string;
  });

  beforeEach(async () => {
    await prisma.inventoryCount.deleteMany({
      where: { tenant_id: tenant.tenantId },
    });
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await prisma.inventoryCount.deleteMany({
      where: { tenant_id: tenant.tenantId },
    });
    await cleanupTestTenantGraph(prisma, otherTenant.tenantId);
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  async function seed(
    rows: Array<{
      status?: InventoryCountStatus;
      effective_date?: Date;
      description?: string;
      tenantId?: string;
      site_id?: string;
    }>,
  ) {
    const base = Date.UTC(2024, 0, 1);
    await prisma.inventoryCount.createMany({
      data: rows.map((row) => {
        seq += 1;
        return {
          tenant_id: tenant.tenantId,
          site_id: row.site_id ?? siteId,
          count_number: `IV-${seq.toString().padStart(6, '0')}`,
          description: row.description ?? null,
          scope: InventoryCountScope.ITEM_LIST,
          effective_date: row.effective_date ?? new Date(base),
          status: row.status ?? InventoryCountStatus.DRAFT,
          createdAt: new Date(base + seq * 1000),
        };
      }),
    });
  }

  const list = (query: Record<string, string>, token = bearer) =>
    request(app.getHttpServer())
      .get(COUNTS)
      .query({ pagination: 'cursor', ...query })
      .set('Authorization', token)
      .set(SCOPE_CONTEXT_HEADER, scopeContext);

  const count = (query: Record<string, string> = {}, token = bearer) =>
    request(app.getHttpServer())
      .get(COUNT)
      .query(query)
      .set('Authorization', token)
      .set(SCOPE_CONTEXT_HEADER, scopeContext);

  // Regression: the former `take: 200` list silently dropped the oldest stocktakes.
  it('pages every stocktake of the site beyond 200, newest first, without gaps', async () => {
    await seed(Array.from({ length: 230 }, () => ({})));
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await list({ limit: '100', ...(cursor ? { cursor } : {}) });
      expect(page.status).toBe(200);
      seen.push(...(page.body.data as { id: string }[]).map((r) => r.id));
      cursor = page.body.meta.nextCursor ?? undefined;
    } while (cursor);
    expect(seen).toHaveLength(230);
    expect(new Set(seen).size).toBe(230);
    const stored = await prisma.inventoryCount.findMany({
      where: { tenant_id: tenant.tenantId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true },
    });
    expect(seen).toEqual(stored.map((row) => row.id));
    expect((await count().expect(200)).body).toMatchObject({
      count: 230,
      isCapped: false,
    });
  });

  // Regression: search, status and Stichtag filters applied only in the browser.
  it('filters by search, status and stocktake date on the server (list and count)', async () => {
    await seed([
      {
        status: InventoryCountStatus.COMPLETED,
        effective_date: new Date(Date.UTC(2024, 11, 31)),
        description: 'Jahresinventur 2024',
      },
      {
        status: InventoryCountStatus.COMPLETED,
        effective_date: new Date(Date.UTC(2025, 5, 30)),
        description: 'Regal 4',
      },
      {
        status: InventoryCountStatus.OPEN,
        effective_date: new Date(Date.UTC(2025, 5, 30)),
      },
    ]);
    const search = await list({ search: 'jahresinventur' }).expect(200);
    expect(search.body.data as unknown[]).toHaveLength(1);
    expect(
      (await list({ status: 'COMPLETED' }).expect(200)).body.data,
    ).toHaveLength(2);
    const dated = {
      status: 'COMPLETED',
      effectiveFrom: new Date(Date.UTC(2025, 0, 1)).toISOString().slice(0, 10),
      effectiveTo: new Date(Date.UTC(2025, 11, 31)).toISOString().slice(0, 10),
    };
    expect((await list(dated).expect(200)).body.data).toHaveLength(1);
    expect((await count(dated).expect(200)).body).toMatchObject({
      count: 1,
      isCapped: false,
    });
  });

  // Regression: another site's or tenant's stocktakes visible in list or count.
  it('never lists or counts another site or tenant', async () => {
    const otherPrisma = createTenantAwarePrisma(
      basePrisma,
      otherTenant.tenantId,
    );
    const foreignSite = await otherPrisma.site.findFirstOrThrow({
      where: { tenant_id: otherTenant.tenantId },
      select: { id: true },
    });
    await otherPrisma.inventoryCount.create({
      data: {
        tenant_id: otherTenant.tenantId,
        site_id: foreignSite.id,
        count_number: 'IV-FOREIGN',
        scope: InventoryCountScope.ITEM_LIST,
        effective_date: new Date(Date.UTC(2025, 0, 1)),
      },
    });
    const mainSite = await prisma.site.findFirstOrThrow({
      where: { id: siteId, tenant_id: tenant.tenantId },
      select: { legal_entity_id: true },
    });
    const branch = await prisma.site.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: mainSite.legal_entity_id,
        code: 'BRANCH-2',
        name: 'Branch 2',
        is_active: true,
      },
    });
    await seed([{}, { site_id: branch.id }]);
    expect((await list({}).expect(200)).body.data).toHaveLength(1);
    expect((await count().expect(200)).body).toMatchObject({ count: 1 });
    await otherPrisma.inventoryCount.deleteMany({
      where: { tenant_id: otherTenant.tenantId },
    });
    await prisma.inventoryCount.deleteMany({
      where: { tenant_id: tenant.tenantId, site_id: branch.id },
    });
    await prisma.site.delete({ where: { id: branch.id } });
  });

  // Regression: role matrix. TECH may not read stocktakes; a missing Scope Context and offset params are refused.
  it('refuses TECH (403), a missing scope context (428) and offset params (400)', async () => {
    const techBearer = await createMemberBearer(
      basePrisma,
      app.get(AuthService),
      tenant,
      'TECH',
    );
    await list({}, techBearer).expect(403);
    await count({}, techBearer).expect(403);
    await request(app.getHttpServer())
      .get(COUNTS)
      .query({ pagination: 'cursor' })
      .set('Authorization', bearer)
      .expect(428);
    expect((await list({ page: '2' }).expect(400)).body.code).toBe(
      'LIST_CURSOR_PARAM_FORBIDDEN',
    );
  });

  // The unpaged contract stays for existing consumers.
  it('keeps the unpaged array without pagination=cursor', async () => {
    await seed([{}, {}]);
    const plain = await request(app.getHttpServer())
      .get(COUNTS)
      .set('Authorization', bearer)
      .expect(200);
    expect(Array.isArray(plain.body)).toBe(true);
    expect(plain.body).toHaveLength(2);
  });
});
