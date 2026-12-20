import { jest } from '@jest/globals';
import { INestApplication } from '@nestjs/common';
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
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const VENDORS = '/api/vendors';
const COUNT = '/api/vendors/capped-count';

describe('Suppliers cursor list (AUT-961 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let otherTenant: TestTenantResult;
  let bearer: string;
  let techBearer: string;
  let scopeContext: string;
  let scopeContextDigest: string;
  let vendorSeq = 0;
  const originalTz = process.env.TZ;

  beforeAll(async () => {
    // Scenario 2 runs under a non-UTC runtime (Node re-reads TZ when it is assigned).
    process.env.TZ = 'Pacific/Auckland';
    stubFirebaseAdminAuthForCustomClaimsE2e();
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'vendor-cursor');
    otherTenant = await createTestTenant(basePrisma, 'vendor-cursor-other');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    bearer = `Bearer ${createTestAuthToken(app.get(AuthService), tenant, {
      auth_time: 1_700_000_000,
    })}`;
    techBearer = await createMemberBearer(
      basePrisma,
      app.get(AuthService),
      tenant,
      'TECH',
    );
    const handshake = await request(app.getHttpServer())
      .post('/api/auth/scope-context')
      .set('Authorization', bearer)
      .expect(200);
    scopeContext = handshake.body.scopeContext as string;
    scopeContextDigest = handshake.body.scopeContextDigest as string;
  });

  beforeEach(async () => {
    await prisma.vendor.deleteMany({ where: { tenant_id: tenant.tenantId } });
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
    await prisma.vendor.deleteMany({ where: { tenant_id: tenant.tenantId } });
    await cleanupTestTenantGraph(prisma, otherTenant.tenantId);
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  async function seedVendors(rows: Array<{ createdAt?: Date; name?: string }>) {
    await prisma.vendor.createMany({
      data: rows.map((row) => {
        const seq = ++vendorSeq;
        return {
          tenant_id: tenant.tenantId,
          name: row.name ?? `Vendor ${seq}`,
          email: `vendor-cursor-${seq}@example.com`,
          account_number: `VC${seq}`,
          ...(row.createdAt ? { createdAt: row.createdAt } : {}),
        };
      }),
    });
  }

  function list(
    query: Record<string, string>,
    context: string | null = scopeContext,
  ) {
    const req = request(app.getHttpServer())
      .get(VENDORS)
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
  it('vendors_static_timestamp_roundtrip', async () => {
    const tiedLate = new Date(Date.UTC(2026, 2, 29, 0, 30, 0, 120));
    const tiedEarly = new Date(Date.UTC(2026, 2, 28, 23, 59, 59, 999));
    await seedVendors([
      { name: 'Same name', createdAt: tiedLate },
      { name: 'Same name', createdAt: tiedLate },
      { name: 'Same name', createdAt: tiedLate },
      { name: 'Alpha', createdAt: tiedEarly },
      { name: 'Alpha', createdAt: tiedEarly },
      { name: 'Zulu', createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 0, 1)) },
      { name: 'Mike', createdAt: new Date(Date.UTC(2026, 5, 1, 12)) },
    ]);
    const stored = await prisma.vendor.findMany({
      where: { tenant_id: tenant.tenantId },
      select: { id: true, name: true, createdAt: true },
    });
    const byTuple = (field: 'name' | 'createdAt', direction: 1 | -1) =>
      [...stored]
        .sort((a, b) => {
          const left = field === 'name' ? a.name : a.createdAt.getTime();
          const right = field === 'name' ? b.name : b.createdAt.getTime();
          const cmp = left < right ? -1 : left > right ? 1 : 0;
          return direction * cmp || direction * (a.id < b.id ? -1 : 1);
        })
        .map((row) => row.id);
    const createdById = new Map(
      stored.map((row) => [row.id, row.createdAt.toISOString()]),
    );

    // Default (no sort) is name ASC, id ASC (the offset default).
    const defaultPage = await list({ limit: '2' }).expect(200);
    expect(defaultPage.body.meta).toMatchObject({
      hasNextPage: true,
      limit: 2,
      scopeContextDigest,
    });
    expect(
      (defaultPage.body.data as { id: string }[]).map((r) => r.id),
    ).toEqual(byTuple('name', 1).slice(0, 2));

    for (const [sortField, sortDirection, expected] of [
      ['name', 'asc', byTuple('name', 1)],
      ['name', 'desc', byTuple('name', -1)],
      ['createdAt', 'asc', byTuple('createdAt', 1)],
      ['createdAt', 'desc', byTuple('createdAt', -1)],
    ] as const) {
      const { seen, cursors } = await pageAll({
        sortField,
        sortDirection,
        limit: '2',
      });
      expect(seen).toEqual(expected);
      if (sortField === 'createdAt') {
        const decoded = decodeListCursor(cursors[0]);
        expect(decoded?.sv).toBe(createdById.get(decoded!.id));
      }
    }
  });

  // Regression: an uncapped or off-by-one probe reports 1000 as capped or 1001 as exact.
  it('vendors_exact_count_boundary', async () => {
    const base = Date.UTC(2026, 0, 1);
    await seedVendors(
      Array.from({ length: 1000 }, (_, index) => ({
        createdAt: new Date(base + index),
      })),
    );
    const exact = await count().expect(200);
    expect(exact.body).toMatchObject({
      count: 1000,
      isCapped: false,
      scopeContextDigest,
    });

    await seedVendors([{ createdAt: new Date(base + 5000) }]);
    const capped = await count().expect(200);
    expect(capped.body).toMatchObject({
      count: 1000,
      isCapped: true,
      scopeContextDigest,
    });
  });

  // Regression (AUT-1823): empty brandIds produced an empty nested `connect` that tenant isolation rejected (500).
  it('creates a vendor with empty brandIds as 201 in the caller tenant', async () => {
    const res = await request(app.getHttpServer())
      .post(VENDORS)
      .set('Authorization', bearer)
      .set(SCOPE_CONTEXT_HEADER, scopeContext)
      .send({
        name: 'Lackiererei ohne Marke',
        email: 'no-brand@example.com',
        accountNumber: 'NB-1',
        brandIds: [],
      })
      .expect(201);
    expect(res.body.supportedBrands).toEqual([]);
    const row = await prisma.vendor.findFirst({
      where: { account_number: 'NB-1' },
    });
    expect(row?.tenant_id).toBe(tenant.tenantId);
  });

  // Regression: the new count route or cursor mode bypassing `vendor.read`.
  it('403 list and count', async () => {
    await request(app.getHttpServer())
      .get(VENDORS)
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

  // AUT-1838: unknown or foreign-tenant id answered 200 with an empty body; invalid id reached the query; AUT-2621: a malformed id answers 404 like an unknown one.
  it.each([
    ['an invalid id', 'not-a-uuid', 404],
    ['an unknown id', '00000000-0000-0000-0000-000000000000', 404],
  ])('GET /vendors/:id with %s answers %i', async (_label, id, status) => {
    await request(app.getHttpServer())
      .get(`${VENDORS}/${id}`)
      .set('Authorization', bearer)
      .expect(status);
  });

  it('GET /vendors/:id answers 404 for a vendor of another tenant and 403 for TECH', async () => {
    const otherPrisma = createTenantAwarePrisma(
      basePrisma,
      otherTenant.tenantId,
    );
    const foreign = await otherPrisma.vendor.create({
      data: {
        tenant_id: otherTenant.tenantId,
        name: 'Foreign Vendor',
        email: `vendor-foreign-detail-${Date.now()}@example.com`,
        account_number: 'VF2',
      },
    });
    await request(app.getHttpServer())
      .get(`${VENDORS}/${foreign.id}`)
      .set('Authorization', bearer)
      .expect(404);
    await request(app.getHttpServer())
      .get(`${VENDORS}/${foreign.id}`)
      .set('Authorization', techBearer)
      .expect(403);
    await otherPrisma.vendor.deleteMany({
      where: { tenant_id: otherTenant.tenantId },
    });
  });

  // Regression: another tenant's suppliers visible in list or count (visibility widened).
  it('never lists or counts another tenant', async () => {
    const otherPrisma = createTenantAwarePrisma(
      basePrisma,
      otherTenant.tenantId,
    );
    await otherPrisma.vendor.create({
      data: {
        tenant_id: otherTenant.tenantId,
        name: 'Foreign Vendor',
        email: `vendor-foreign-${Date.now()}@example.com`,
        account_number: 'VF1',
      },
    });
    await seedVendors([{ name: 'Own Vendor' }]);
    const page = await list({}).expect(200);
    expect(
      (page.body.data as { name: string }[]).map((row) => row.name),
    ).toEqual(['Own Vendor']);
    const counted = await count().expect(200);
    expect(counted.body).toMatchObject({ count: 1, isCapped: false });
    await otherPrisma.vendor.deleteMany({
      where: { tenant_id: otherTenant.tenantId },
    });
  });

  // AUT-1835: a deactivated supplier leaves the default list and count, shows with includeInactive, and returns on reactivation.
  it('hides inactive suppliers by default, shows them with includeInactive and reactivates', async () => {
    await seedVendors([{ name: 'Aktiv GmbH' }, { name: 'Ehemalig GmbH' }]);
    const former = await prisma.vendor.findFirstOrThrow({
      where: { name: 'Ehemalig GmbH' },
    });
    await request(app.getHttpServer())
      .put(`${VENDORS}/${former.id}`)
      .set('Authorization', bearer)
      .send({ isActive: false })
      .expect(200);

    const names = (body: { data: { name: string }[] }) =>
      body.data.map((row) => row.name);
    expect(names((await list({}).expect(200)).body)).toEqual(['Aktiv GmbH']);
    expect((await count().expect(200)).body).toMatchObject({ count: 1 });
    expect(
      names((await list({ includeInactive: 'true' }).expect(200)).body),
    ).toEqual(['Aktiv GmbH', 'Ehemalig GmbH']);
    expect(
      (await count({ includeInactive: 'true' }).expect(200)).body,
    ).toMatchObject({ count: 2 });

    const offset = await request(app.getHttpServer())
      .get(VENDORS)
      .set('Authorization', bearer)
      .expect(200);
    expect(names(offset.body)).toEqual(['Aktiv GmbH']);
    const detail = await request(app.getHttpServer())
      .get(`${VENDORS}/${former.id}`)
      .set('Authorization', bearer)
      .expect(200);
    expect(detail.body.is_active).toBe(false);

    await request(app.getHttpServer())
      .put(`${VENDORS}/${former.id}`)
      .set('Authorization', bearer)
      .send({ isActive: true })
      .expect(200);
    expect(names((await list({}).expect(200)).body)).toEqual([
      'Aktiv GmbH',
      'Ehemalig GmbH',
    ]);
  });

  // Regression: search ignored in cursor mode or count; offset paging mixed into a cursor chain; unsupported sort.
  it('applies search, rejects bad input and binds the cursor to the search', async () => {
    await seedVendors([
      { name: 'Alpha Parts' },
      { name: 'Beta Tyres' },
      { name: 'Alpha Tools' },
    ]);
    const page = await list({ search: 'alpha' }).expect(200);
    expect(
      (page.body.data as { name: string }[]).map((row) => row.name),
    ).toEqual(['Alpha Parts', 'Alpha Tools']);
    expect((await count({ search: 'alpha' }).expect(200)).body).toMatchObject({
      count: 2,
      isCapped: false,
    });

    expect((await list({ sortField: 'email' }).expect(400)).body.code).toBe(
      'LIST_CURSOR_SORT_UNSUPPORTED',
    );
    expect((await list({ page: '2' }).expect(400)).body.code).toBe(
      'LIST_CURSOR_PARAM_FORBIDDEN',
    );
    expect((await count({ pageSize: '10' }).expect(400)).body.code).toBe(
      'LIST_CURSOR_PARAM_FORBIDDEN',
    );

    const first = await list({ limit: '1', search: 'alpha' }).expect(200);
    const cursor = first.body.meta.nextCursor as string;
    expect(cursor).toBeTruthy();
    await list({ limit: '1', search: 'beta', cursor }).expect(400);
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

    await seedVendors([{ name: 'Legacy' }]);
    const offset = await request(app.getHttpServer())
      .get(VENDORS)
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

  // AUT-1847: the brand filter finds suppliers by supportedBrands, not by name, in the caller tenant only.
  it('filters the list, the count and the offset list by brand inside the tenant', async () => {
    const brandName = `Bosch-${Date.now()}`;
    const brand = await prisma.brand.create({
      data: {
        tenant_id: tenant.tenantId,
        name: brandName,
        normalized_name: brandName.toLowerCase(),
        isPartManufacturer: true,
      },
    });
    const otherBrand = await prisma.brand.create({
      data: {
        tenant_id: tenant.tenantId,
        name: `${brandName}-other`,
        normalized_name: `${brandName.toLowerCase()}-other`,
        isPartManufacturer: true,
      },
    });
    await seedVendors([{ name: 'Autoteile Berger' }, { name: 'Ohne Marke' }]);
    const berger = await prisma.vendor.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, name: 'Autoteile Berger' },
    });
    await prisma.vendor.update({
      where: { id: berger.id },
      data: { supportedBrands: { connect: [{ id: brand.id }] } },
    });
    const brandIds = String(brand.id);

    const page = await list({ brandIds }).expect(200);
    expect((page.body.data as { name: string }[]).map((r) => r.name)).toEqual([
      'Autoteile Berger',
    ]);
    const counted = await count({ brandIds }).expect(200);
    expect(counted.body.count).toBe(1);
    const none = await list({ brandIds: String(otherBrand.id) }).expect(200);
    expect(none.body.data).toEqual([]);
    const both = await list({
      brandIds: `${brand.id},${otherBrand.id}`,
    }).expect(200);
    expect(both.body.data).toHaveLength(1);

    const offset = await request(app.getHttpServer())
      .get(VENDORS)
      .query({ page: '1', pageSize: '10', brandIds })
      .set('Authorization', bearer)
      .expect(200);
    expect((offset.body.data as { name: string }[]).map((r) => r.name)).toEqual(
      ['Autoteile Berger'],
    );
    expect(offset.body.meta.total).toBe(1);
  });
});
