import { jest } from '@jest/globals';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { decodeListCursor } from '../src/common/list-cursor/list-cursor.codec.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { viennaIsoDay } from '../src/vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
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

const DUE = '/api/vehicle-stock/gewaehrleistung-due';
const COUNT = '/api/vehicle-stock/gewaehrleistung-due/capped-count';

describe('Gewährleistung-due cursor list (AUT-963 e2e)', () => {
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
  let saleSeq = 0;
  const originalTz = process.env.TZ;

  beforeAll(async () => {
    // The static timestamp scenario runs under a non-UTC runtime (Node re-reads TZ when it is assigned).
    process.env.TZ = 'Pacific/Auckland';
    stubFirebaseAdminAuthForCustomClaimsE2e();
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'gwl-cursor');
    otherTenant = await createTestTenant(basePrisma, 'gwl-cursor-other');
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
          last_name: 'Warranty',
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
    await clearSales(prisma, tenant.tenantId);
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
    await clearSales(prisma, tenant.tenantId);
    await cleanupTestTenantGraph(prisma, otherTenant.tenantId);
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  async function clearSales(db: PrismaService, tenantId: string) {
    await db.vehicleSale.deleteMany({ where: { tenant_id: tenantId } });
    await db.vehicle.deleteMany({ where: { tenant_id: tenantId } });
  }

  /** Days from today on the Vienna day, the day the due-list window starts from. */
  function dayPlus(days: number): Date {
    const due = new Date(`${viennaIsoDay(new Date())}T00:00:00.000Z`);
    due.setUTCDate(due.getUTCDate() + days);
    return due;
  }

  async function seedSales(
    rows: Array<{
      days: number;
      site_id?: string;
      consumer?: boolean;
      status?: 'INVOICED' | 'DRAFT';
    }>,
    db: PrismaService = prisma,
    scope: { tenantId: string; customerId: string } = {
      tenantId: tenant.tenantId,
      customerId,
    },
  ) {
    const fixtures = rows.map((row) => ({
      ...row,
      vehicleId: randomUUID(),
      sequence: ++saleSeq,
    }));
    await db.vehicle.createMany({
      data: fixtures.map((row) => ({
        id: row.vehicleId,
        tenant_id: scope.tenantId,
        site_id: row.site_id ?? siteId,
        make: 'Synthetic',
        model: `Fixture ${row.sequence}`,
        year: 2020,
      })),
    });
    await db.vehicleSale.createMany({
      data: fixtures.map((row) => ({
        tenant_id: scope.tenantId,
        site_id: row.site_id ?? siteId,
        sale_number: `SYN-${String(row.sequence).padStart(6, '0')}`,
        status: row.status ?? 'INVOICED',
        vehicle_id: row.vehicleId,
        customer_id: scope.customerId,
        sale_price: 1000,
        buyer_is_consumer: row.consumer ?? true,
        gewaehrleistung_ends_on: dayPlus(row.days),
        gewaehrleistung_rule_version: 'synthetic-test-rule',
      })),
    });
  }

  function list(
    query: Record<string, string>,
    context: string | null = scopeContext,
  ) {
    const req = request(app.getHttpServer())
      .get(DUE)
      .query({ endsWithinDays: '90', pagination: 'cursor', ...query })
      .set('Authorization', bearer);
    return context === null ? req : req.set(SCOPE_CONTEXT_HEADER, context);
  }

  function count(
    query: Record<string, string> = {},
    context: string | null = scopeContext,
  ) {
    const req = request(app.getHttpServer())
      .get(COUNT)
      .query({ endsWithinDays: '90', ...query })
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

  // Regression: a local-time or second-precision cursor value skips or repeats rows that share an end day.
  it('gewaehrleistungDue_static_timestamp_roundtrip', async () => {
    await seedSales([
      { days: 10 },
      { days: 10 },
      { days: 10 },
      { days: 0 },
      { days: 0 },
      { days: 45 },
      { days: 90 },
    ]);
    const stored = await prisma.vehicleSale.findMany({
      where: { tenant_id: tenant.tenantId },
      select: { id: true, gewaehrleistung_ends_on: true },
    });
    const byTuple = (direction: 1 | -1) =>
      [...stored]
        .sort(
          (a, b) =>
            direction *
              (a.gewaehrleistung_ends_on!.getTime() -
                b.gewaehrleistung_ends_on!.getTime()) ||
            direction * (a.id < b.id ? -1 : 1),
        )
        .map((row) => row.id);
    const endsById = new Map(
      stored.map((row) => [row.id, row.gewaehrleistung_ends_on!.toISOString()]),
    );

    // Default (no sort) is gewaehrleistung_ends_on ASC, id ASC, the order of the unpaged list.
    const defaultPage = await list({ limit: '2' }).expect(200);
    expect(defaultPage.body.meta).toMatchObject({
      hasNextPage: true,
      limit: 2,
      scopeContextDigest,
    });
    expect(
      (defaultPage.body.data as { id: string }[]).map((r) => r.id),
    ).toEqual(byTuple(1).slice(0, 2));

    for (const [sortDirection, expected] of [
      ['asc', byTuple(1)],
      ['desc', byTuple(-1)],
    ] as const) {
      const { seen, cursors } = await pageAll({
        sortField: 'gewaehrleistung_ends_on',
        sortDirection,
        limit: '2',
      });
      expect(seen).toEqual(expected);
      const decoded = decodeListCursor(cursors[0]);
      expect(decoded?.sv).toBe(endsById.get(decoded!.id));
    }

    // The unpaged list (no `pagination=cursor`) keeps its contract and order.
    const legacy = await request(app.getHttpServer())
      .get(DUE)
      .query({ endsWithinDays: '90' })
      .set('Authorization', bearer)
      .expect(200);
    expect((legacy.body.data as { id: string }[]).map((r) => r.id)).toEqual(
      byTuple(1),
    );
    expect(legacy.body.meta).toEqual({
      total: 7,
      page: 1,
      pageSize: 7,
      pageCount: 1,
    });
    expect(legacy.body.meta.scopeContextDigest).toBeUndefined();
  });

  // Regression: an uncapped or off-by-one probe reports 1000 as capped or 1001 as exact.
  it('gewaehrleistungDue_exact_count_boundary', async () => {
    await seedSales(Array.from({ length: 1000 }, () => ({ days: 5 })));
    const exact = await count().expect(200);
    expect(exact.body).toMatchObject({
      count: 1000,
      isCapped: false,
      scopeContextDigest,
    });

    await seedSales([{ days: 6 }]);
    const capped = await count().expect(200);
    expect(capped.body).toMatchObject({
      count: 1000,
      isCapped: true,
      scopeContextDigest,
    });
  });

  // Regression: the new count route or cursor mode bypassing `vehicle_stock.gewaehrleistung.read`.
  it('403 list and count', async () => {
    const techBearer = await createMemberBearer(
      basePrisma,
      app.get(AuthService),
      tenant,
      'TECH',
    );
    await request(app.getHttpServer())
      .get(DUE)
      .query({ endsWithinDays: '30', pagination: 'cursor' })
      .set('Authorization', techBearer)
      .set(SCOPE_CONTEXT_HEADER, scopeContext)
      .expect(403);
    await request(app.getHttpServer())
      .get(COUNT)
      .query({ endsWithinDays: '30' })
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

  // Regression: another site's or tenant's sales visible in list or count; window or consumer filter widened.
  it('never lists or counts another site or tenant and keeps the window and consumer filter', async () => {
    const otherPrisma = createTenantAwarePrisma(
      basePrisma,
      otherTenant.tenantId,
    );
    const foreignCustomer = await otherPrisma.customer.create({
      data: {
        tenant_id: otherTenant.tenantId,
        first_name: 'Foreign',
        last_name: 'Customer',
        type: 'PRIVATE',
      },
    });
    const foreignSite = await otherPrisma.site.findFirstOrThrow({
      where: { tenant_id: otherTenant.tenantId },
      select: { id: true },
    });
    await seedSales([{ days: 3, site_id: foreignSite.id }], otherPrisma, {
      tenantId: otherTenant.tenantId,
      customerId: foreignCustomer.id,
    });
    await seedSales([
      { days: 3 },
      { days: 3, site_id: otherSiteId },
      { days: 3, consumer: false },
      { days: 3, status: 'DRAFT' },
      { days: 31 },
      { days: -1 },
    ]);

    const thirty = await list({ endsWithinDays: '30' }).expect(200);
    expect(thirty.body.data as unknown[]).toHaveLength(1);
    expect(
      (await count({ endsWithinDays: '30' }).expect(200)).body,
    ).toMatchObject({ count: 1, isCapped: false });
    const ninety = await list({ endsWithinDays: '90' }).expect(200);
    expect(ninety.body.data as unknown[]).toHaveLength(2);
    expect(
      (await count({ endsWithinDays: '90' }).expect(200)).body,
    ).toMatchObject({ count: 2, isCapped: false });
    await clearSales(otherPrisma, otherTenant.tenantId);
  });

  // Regression: unsupported sort accepted; missing active site; rows carrying fields the unpaged list never had.
  it('rejects an unsupported sort and a missing active site, and returns the unpaged row shape', async () => {
    await seedSales([{ days: 4 }]);
    const row = (await list({}).expect(200)).body.data[0] as Record<
      string,
      unknown
    >;
    expect(Object.keys(row).sort()).toEqual(
      [
        'customer',
        'customer_hint',
        'customer_id',
        'follow_up',
        'garantie_months',
        'gewaehrleistung_ends_on',
        'gewaehrleistung_rule_version',
        'handed_over_at',
        'id',
        'phone_consent_allowed',
        'phone_contact',
        'presumption_ends_on',
        'sale_number',
        'site',
        'stand',
        'vehicle',
        'vehicle_id',
        'work_order',
      ].sort(),
    );
    expect(Object.keys(row.customer as object).sort()).toEqual(
      [
        'company_name',
        'email',
        'first_name',
        'further_phones',
        'id',
        'last_name',
        'phone',
        'type',
      ].sort(),
    );

    expect(
      (await list({ sortField: 'sale_number' }).expect(400)).body.code,
    ).toBe('LIST_CURSOR_SORT_UNSUPPORTED');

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

  // Regression: a cursor from one window served for another (cursor hash not bound to the filter).
  it('binds the cursor to its window', async () => {
    await seedSales([{ days: 1 }, { days: 2 }, { days: 3 }]);
    const first = await list({ limit: '1', endsWithinDays: '30' }).expect(200);
    expect(first.body.meta.hasNextPage).toBe(true);
    const rejected = await list({
      limit: '1',
      endsWithinDays: '60',
      cursor: first.body.meta.nextCursor as string,
    }).expect(400);
    expect(rejected.body.code).toBe('LIST_CURSOR_INVALID');
  });

  // Regression: cursor list or count served without, or with a stale, Scope Context.
  it('requires a matching scope context', async () => {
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
  });
});
