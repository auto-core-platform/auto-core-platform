import { jest } from '@jest/globals';
import { INestApplication } from '@nestjs/common';
import { TyreSeason, TyreSetStatus } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { decodeListCursor } from '../src/common/list-cursor/list-cursor.codec.js';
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
import { testTyreSetNumber } from './tyre-set-number-fixture.js';

const SETS = '/api/tyre-sets';
const COUNT = '/api/tyre-sets/capped-count';

describe('Tyre storage cursor list (AUT-962 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let otherTenant: TestTenantResult;
  let siteId: string;
  let otherSiteId: string;
  let customerId: string;
  let bearer: string;
  let scopeContext: string;
  let scopeContextDigest: string;
  let setSeq = 0;
  const originalTz = process.env.TZ;

  beforeAll(async () => {
    // Scenario 1 runs under a non-UTC runtime (Node re-reads TZ when it is assigned).
    process.env.TZ = 'Pacific/Auckland';
    stubFirebaseAdminAuthForCustomClaimsE2e();
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'tyre-cursor');
    otherTenant = await createTestTenant(basePrisma, 'tyre-cursor-other');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    const mainSite = await prisma.site.findFirstOrThrow({
      where: { id: siteId, tenant_id: tenant.tenantId },
      select: { legal_entity_id: true },
    });
    otherSiteId = (
      await prisma.site.create({
        data: {
          tenant_id: tenant.tenantId,
          legal_entity_id: mainSite.legal_entity_id,
          code: 'BRANCH-2',
          name: 'Branch 2',
          is_active: true,
        },
      })
    ).id;
    customerId = (
      await prisma.customer.create({
        data: {
          tenant_id: tenant.tenantId,
          first_name: 'Cursor',
          last_name: 'Tyres',
          email: `tyre-cursor-${Date.now()}@example.com`,
          type: 'PRIVATE',
        },
      })
    ).id;

    bearer = `Bearer ${createTestAuthToken(app.get(AuthService), tenant, {
      auth_time: 1_700_000_000,
    })}`;
    const handshake = await request(app.getHttpServer())
      .post('/api/auth/scope-context')
      .set('Authorization', bearer)
      .expect(200);
    scopeContext = handshake.body.scopeContext as string;
    scopeContextDigest = handshake.body.scopeContextDigest as string;
  });

  beforeEach(async () => {
    await prisma.tyreSet.deleteMany({ where: { tenant_id: tenant.tenantId } });
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
    await prisma.tyreSet.deleteMany({ where: { tenant_id: tenant.tenantId } });
    await cleanupTestTenantGraph(prisma, otherTenant.tenantId);
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  async function seedSets(
    rows: Array<{
      updatedAt?: Date;
      season?: TyreSeason;
      status?: TyreSetStatus;
      site_id?: string;
    }>,
  ) {
    await prisma.tyreSet.createMany({
      data: rows.map((row) => ({
        tenant_id: tenant.tenantId,
        site_id: row.site_id ?? siteId,
        customer_id: customerId,
        number: testTyreSetNumber(),
        label: `Set ${++setSeq}`,
        season: row.season ?? TyreSeason.WINTER,
        status: row.status ?? TyreSetStatus.IN_STORAGE,
        ...(row.updatedAt ? { updatedAt: row.updatedAt } : {}),
      })),
    });
  }

  function list(
    query: Record<string, string>,
    context: string | null = scopeContext,
  ) {
    const req = request(app.getHttpServer())
      .get(SETS)
      .query({ pagination: 'cursor', ...query })
      .set('Authorization', bearer);
    return context === null ? req : req.set(SCOPE_CONTEXT_HEADER, context);
  }

  function count(
    query: Record<string, string> = {},
    context: string | null = scopeContext,
  ) {
    const req = request(app.getHttpServer())
      .get(COUNT)
      .query(query)
      .set('Authorization', bearer);
    return context === null ? req : req.set(SCOPE_CONTEXT_HEADER, context);
  }

  async function pageAll(query: Record<string, string>) {
    const seen: string[] = [];
    const cursors: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await list({
        ...query,
        ...(cursor ? { cursor } : {}),
      }).expect(200);
      seen.push(...(page.body.data as { id: string }[]).map((row) => row.id));
      cursor = page.body.meta.nextCursor ?? undefined;
      if (cursor) cursors.push(cursor);
    } while (cursor);
    return { seen, cursors };
  }

  // Regression: a local-time or second-precision cursor value skips or repeats rows that share a timestamp.
  it('tyreStorage_static_timestamp_roundtrip', async () => {
    const tiedLate = new Date(Date.UTC(2026, 2, 29, 0, 30, 0, 120));
    const tiedEarly = new Date(Date.UTC(2026, 2, 28, 23, 59, 59, 999));
    await seedSets([
      { updatedAt: tiedLate },
      { updatedAt: tiedLate },
      { updatedAt: tiedLate },
      { updatedAt: tiedEarly },
      { updatedAt: tiedEarly },
      { updatedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 0, 1)) },
      { updatedAt: new Date(Date.UTC(2026, 5, 1, 12)) },
    ]);
    const stored = await prisma.tyreSet.findMany({
      where: { tenant_id: tenant.tenantId },
      select: { id: true, updatedAt: true },
    });
    const byTuple = (direction: 1 | -1) =>
      [...stored]
        .sort(
          (a, b) =>
            direction * (a.updatedAt.getTime() - b.updatedAt.getTime()) ||
            direction * (a.id < b.id ? -1 : 1),
        )
        .map((row) => row.id);
    const updatedById = new Map(
      stored.map((row) => [row.id, row.updatedAt.toISOString()]),
    );

    // Default (no sort) is updatedAt DESC, id DESC (the offset default).
    const defaultPage = await list({ limit: '2' }).expect(200);
    expect(defaultPage.body.meta).toMatchObject({
      hasNextPage: true,
      limit: 2,
      scopeContextDigest,
    });
    expect(
      (defaultPage.body.data as { id: string }[]).map((r) => r.id),
    ).toEqual(byTuple(-1).slice(0, 2));

    for (const [sortDirection, expected] of [
      ['asc', byTuple(1)],
      ['desc', byTuple(-1)],
    ] as const) {
      const { seen, cursors } = await pageAll({
        sortField: 'updatedAt',
        sortDirection,
        limit: '2',
      });
      expect(seen).toEqual(expected);
      const decoded = decodeListCursor(cursors[0]);
      expect(decoded?.sv).toBe(updatedById.get(decoded!.id));
    }
  });

  // Regression: an uncapped or off-by-one probe reports 1000 as capped or 1001 as exact.
  it('tyreStorage_exact_count_boundary', async () => {
    const base = Date.UTC(2026, 0, 1);
    await seedSets(
      Array.from({ length: 1000 }, (_, index) => ({
        updatedAt: new Date(base + index),
      })),
    );
    const exact = await count().expect(200);
    expect(exact.body).toMatchObject({
      count: 1000,
      isCapped: false,
      scopeContextDigest,
    });

    await seedSets([{ updatedAt: new Date(base + 5000) }]);
    const capped = await count().expect(200);
    expect(capped.body).toMatchObject({
      count: 1000,
      isCapped: true,
      scopeContextDigest,
    });
  });

  // Regression: the new count route or cursor mode bypassing `tyre.set.read`.
  it('403 list and count', async () => {
    const techBearer = await createMemberBearer(
      basePrisma,
      app.get(AuthService),
      tenant,
      'TECH',
    );
    await request(app.getHttpServer())
      .get(SETS)
      .query({ pagination: 'cursor' })
      .set('Authorization', techBearer)
      .set(SCOPE_CONTEXT_HEADER, scopeContext)
      .expect(403);
    await request(app.getHttpServer())
      .get(COUNT)
      .set('Authorization', techBearer)
      .set(SCOPE_CONTEXT_HEADER, scopeContext)
      .expect(403);
  });

  // Regression: offset paging mixed into a cursor chain.
  it('forbidden page param', async () => {
    expect((await list({ page: '2' }).expect(400)).body.code).toBe(
      'LIST_CURSOR_PARAM_FORBIDDEN',
    );
    expect((await list({ pageSize: '10' }).expect(400)).body.code).toBe(
      'LIST_CURSOR_PARAM_FORBIDDEN',
    );
    expect((await count({ page: '2' }).expect(400)).body.code).toBe(
      'LIST_CURSOR_PARAM_FORBIDDEN',
    );
  });

  // Regression: another site's or tenant's sets visible in list or count (visibility widened).
  it('never lists or counts another site or tenant', async () => {
    const otherPrisma = createTenantAwarePrisma(
      basePrisma,
      otherTenant.tenantId,
    );
    const foreignCustomer = await otherPrisma.customer.create({
      data: {
        tenant_id: otherTenant.tenantId,
        first_name: 'Foreign',
        last_name: 'Customer',
        email: `tyre-foreign-${Date.now()}@example.com`,
        type: 'PRIVATE',
      },
    });
    const otherSite = await otherPrisma.site.findFirstOrThrow({
      where: { tenant_id: otherTenant.tenantId },
      select: { id: true },
    });
    await otherPrisma.tyreSet.create({
      data: {
        tenant_id: otherTenant.tenantId,
        site_id: otherSite.id,
        customer_id: foreignCustomer.id,
        number: testTyreSetNumber(),
        label: 'FOREIGN',
        season: TyreSeason.SUMMER,
      },
    });
    await seedSets([{}, { site_id: otherSiteId }]);
    const page = await list({}).expect(200);
    expect(page.body.data as { siteId: string }[]).toHaveLength(1);
    expect((page.body.data as { siteId: string }[])[0].siteId).toBe(siteId);
    const counted = await count().expect(200);
    expect(counted.body).toMatchObject({ count: 1, isCapped: false });
    await otherPrisma.tyreSet.deleteMany({
      where: { tenant_id: otherTenant.tenantId },
    });
  });

  // Regression: filters ignored in cursor mode or count; unsupported sort accepted; missing active site.
  it('applies filters, rejects an unsupported sort and a missing active site', async () => {
    await seedSets([
      { season: TyreSeason.WINTER, status: TyreSetStatus.IN_STORAGE },
      { season: TyreSeason.SUMMER, status: TyreSetStatus.IN_STORAGE },
      { season: TyreSeason.SUMMER, status: TyreSetStatus.DISPOSED },
    ]);
    const summer = await list({ season: 'SUMMER' }).expect(200);
    expect(summer.body.data as unknown[]).toHaveLength(2);
    expect((await count({ season: 'SUMMER' }).expect(200)).body).toMatchObject({
      count: 2,
      isCapped: false,
    });
    expect(
      (await count({ season: 'SUMMER', status: 'DISPOSED' }).expect(200)).body,
    ).toMatchObject({ count: 1, isCapped: false });

    expect((await list({ sortField: 'label' }).expect(400)).body.code).toBe(
      'LIST_CURSOR_SORT_UNSUPPORTED',
    );

    const user = await basePrisma.user.findFirstOrThrow({
      where: { firebaseUid: tenant.firebaseUid },
    });
    await basePrisma.user.update({
      where: { id: user.id },
      data: { active_site_id: null },
    });
    try {
      for (const call of [() => list({}), () => count()]) {
        const response = await call().expect(422);
        expect(response.body.code).toBe('ACTIVE_SITE_REQUIRED');
      }
    } finally {
      await basePrisma.user.update({
        where: { id: user.id },
        data: { active_site_id: user.active_site_id },
      });
    }
  });

  // AUT-2094: the list search finds the same fields as Ctrl+K and stays on tenant and active site.
  it('search finds a set by customer words, label, bin, brand and plate, only on the active site', async () => {
    const gruber = await prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: 'Markus',
        last_name: 'Gruber',
        email: `tyre-gruber-${Date.now()}@example.com`,
        type: 'PRIVATE',
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        customer_id: gruber.id,
        make: 'Skoda',
        model: 'Octavia',
        year: 2020,
        plate: 'G-482 UA',
        plate_normalized: 'G482UA',
      },
    });
    const base = {
      tenant_id: tenant.tenantId,
      customer_id: gruber.id,
      vehicle_id: vehicle.id,
      season: TyreSeason.WINTER,
    };
    await prisma.tyreSet.create({
      data: {
        ...base,
        site_id: siteId,
        number: testTyreSetNumber(),
        label: 'Octavia Winter',
        bin_label: 'R-02',
        brand: 'Michelin',
      },
    });
    await prisma.tyreSet.create({
      data: {
        ...base,
        site_id: otherSiteId,
        number: testTyreSetNumber(),
        label: 'Octavia Winter other site',
        bin_label: 'R-02',
      },
    });
    await seedSets([{}]);
    for (const search of [
      'Gruber',
      'Markus Gruber',
      'gruber markus',
      'Octavia',
      'R-02',
      'Michelin',
      'g 482 ua',
    ]) {
      const page = await list({ search }).expect(200);
      const labels = (page.body.data as { label: string }[]).map(
        (row) => `${search}: ${row.label}`,
      );
      expect(labels).toEqual([`${search}: Octavia Winter`]);
    }
    const none = await list({ search: 'Nobody' }).expect(200);
    expect(none.body.data as unknown[]).toHaveLength(0);
  });

  // Regression: a cursor from one filter set served for another (cursor hash not bound to filters).
  it('binds the cursor to its filters', async () => {
    await seedSets([{}, {}, {}]);
    const first = await list({ limit: '1', season: 'WINTER' }).expect(200);
    expect(first.body.meta.hasNextPage).toBe(true);
    const cursor = first.body.meta.nextCursor as string;
    const rejected = await list({
      limit: '1',
      season: 'SUMMER',
      cursor,
    }).expect(400);
    expect(rejected.body.code).toBe('LIST_CURSOR_INVALID');
  });

  // Regression: cursor list or count served without, or with a stale, Scope Context; offset mode unchanged.
  it('requires matching scope context and leaves offset mode unchanged', async () => {
    for (const call of [() => list({}, null), () => count({}, null)]) {
      const response = await call().expect(428);
      expect(response.body.code).toBe('CONTEXT_REQUIRED');
    }
    const [payload, signature] = scopeContext.split('.');
    const tampered = `${payload}.${signature.slice(1)}x`;
    for (const call of [() => list({}, tampered), () => count({}, tampered)]) {
      const response = await call().expect(412);
      expect(response.body.code).toBe('CONTEXT_MISMATCH');
    }

    await seedSets([{}]);
    const offset = await request(app.getHttpServer())
      .get(SETS)
      .query({ page: '1', pageSize: '10' })
      .set('Authorization', bearer)
      .expect(200);
    expect(offset.body.meta).toMatchObject({
      total: 1,
      page: 1,
      pageSize: 10,
      pageCount: 1,
    });
    expect(offset.body.meta.scopeContextDigest).toBeUndefined();
  });
});
