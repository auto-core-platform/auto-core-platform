import { INestApplication } from '@nestjs/common';
import { WorkshopEstimateStatus } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { decodeListCursor } from '../src/common/list-cursor/list-cursor.codec.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createSiteMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const ESTIMATES = '/api/workshop/estimates';
const COUNT = '/api/workshop/estimates/capped-count';

describe('Workshop estimates cursor list (AUT-959 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let siteId: string;
  let vehicleId: string;
  let bearer: string;
  let scopeContext: string;
  let seq = 0;
  const originalTz = process.env.TZ;

  beforeAll(async () => {
    // Scenario 1 runs under a non-UTC runtime (Node re-reads TZ when it is assigned).
    process.env.TZ = 'Pacific/Auckland';
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'est-cursor');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    bearer = `Bearer ${createTestAuthToken(app.get(AuthService), tenant, {
      auth_time: 1_700_000_000,
    })}`;
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2021,
        vin: 'ESTCURSORE2E00001',
      },
    });
    vehicleId = vehicle.id;
    const handshake = await request(app.getHttpServer())
      .post('/api/auth/scope-context')
      .set('Authorization', bearer)
      .expect(200);
    scopeContext = handshake.body.scopeContext as string;
  });

  beforeEach(async () => {
    await prisma.workshopEstimateVersion.deleteMany({
      where: { tenant_id: tenant.tenantId },
    });
    await prisma.workshopEstimate.deleteMany({
      where: { tenant_id: tenant.tenantId },
    });
    await prisma.workshopOrder.deleteMany({
      where: { tenant_id: tenant.tenantId },
    });
  });

  afterAll(async () => {
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  async function seedEstimateVersions(
    sentAts: (Date | null)[],
    status: WorkshopEstimateStatus = WorkshopEstimateStatus.APPROVED,
  ) {
    const start = seq + 1;
    const ordersData = sentAts.map((_, index) => ({
      tenant_id: tenant.tenantId,
      site_id: siteId,
      order_number: `WO-EC-${start + index}`,
      vehicle_id: vehicleId,
      odometer: 1000,
      fuel_level: 50,
    }));
    seq += sentAts.length;

    await prisma.workshopOrder.createMany({ data: ordersData });
    const orders = await prisma.workshopOrder.findMany({
      where: {
        tenant_id: tenant.tenantId,
        order_number: { in: ordersData.map((o) => o.order_number) },
      },
      select: { id: true, order_number: true },
    });
    const orderIdByNum = new Map(orders.map((o) => [o.order_number, o.id]));

    const estimatesData = ordersData.map((o, index) => ({
      tenant_id: tenant.tenantId,
      site_id: siteId,
      workshop_order_id: orderIdByNum.get(o.order_number)!,
      estimate_number: `KV-EC-${start + index}`,
      year: 2026,
    }));
    await prisma.workshopEstimate.createMany({ data: estimatesData });
    const estimates = await prisma.workshopEstimate.findMany({
      where: {
        tenant_id: tenant.tenantId,
        estimate_number: { in: estimatesData.map((e) => e.estimate_number) },
      },
      select: { id: true, estimate_number: true },
    });
    const estimateIdByNum = new Map(
      estimates.map((e) => [e.estimate_number, e.id]),
    );

    await prisma.workshopEstimateVersion.createMany({
      data: estimatesData.map((e, index) => ({
        tenant_id: tenant.tenantId,
        estimate_id: estimateIdByNum.get(e.estimate_number)!,
        version: 1,
        status,
        sent_at: sentAts[index],
      })),
    });
  }

  function list(query: Record<string, string>, context = scopeContext) {
    return request(app.getHttpServer())
      .get(ESTIMATES)
      .query({ pagination: 'cursor', ...query })
      .set('Authorization', bearer)
      .set(SCOPE_CONTEXT_HEADER, context);
  }

  function count(query: Record<string, string> = {}, context = scopeContext) {
    return request(app.getHttpServer())
      .get(COUNT)
      .query(query)
      .set('Authorization', bearer)
      .set(SCOPE_CONTEXT_HEADER, context);
  }

  // Regression: a local-time, second-precision, or nulls-first cursor skips or repeats rows sharing sent_at.
  it('estimates_static_timestamp_roundtrip', async () => {
    const tiedLate = new Date(Date.UTC(2026, 2, 29, 0, 30, 0, 120));
    const tiedEarly = new Date(Date.UTC(2026, 2, 28, 23, 59, 59, 999));
    await seedEstimateVersions([
      tiedLate,
      tiedLate,
      tiedLate,
      tiedEarly,
      tiedEarly,
      new Date(Date.UTC(2026, 0, 1, 0, 0, 0, 1)),
      new Date(Date.UTC(2026, 5, 1, 12, 0, 0, 0)),
      null,
      null,
    ]);
    const stored = await prisma.workshopEstimateVersion.findMany({
      where: { tenant_id: tenant.tenantId },
      select: { id: true, sent_at: true },
    });
    const byTuple = (direction: 1 | -1) =>
      [...stored]
        .sort((a, b) => {
          if (a.sent_at === null && b.sent_at === null) {
            return direction * (a.id < b.id ? -1 : 1);
          }
          if (a.sent_at === null) return 1;
          if (b.sent_at === null) return -1;
          return (
            direction * (a.sent_at.getTime() - b.sent_at.getTime()) ||
            direction * (a.id < b.id ? -1 : 1)
          );
        })
        .map((row) => row.id);
    const sentAtById = new Map(
      stored.map((row) => [
        row.id,
        row.sent_at ? row.sent_at.toISOString() : null,
      ]),
    );

    for (const [sortDirection, expected] of [
      ['desc', byTuple(-1)],
      ['asc', byTuple(1)],
    ] as const) {
      const seen: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await list({
          sortField: 'sent_at',
          sortDirection,
          limit: '2',
          ...(cursor ? { cursor } : {}),
        }).expect(200);
        const ids = (page.body.data as { version_id: string }[]).map(
          (row) => row.version_id,
        );
        seen.push(...ids);
        cursor = page.body.meta.nextCursor ?? undefined;
        if (cursor) {
          const decoded = decodeListCursor(cursor);
          expect(decoded?.id).toBe(ids.at(-1));
          expect(decoded?.sv).toBe(sentAtById.get(ids.at(-1)!));
        }
      } while (cursor);
      expect(seen).toEqual(expected);
    }
  });

  // Regression: an uncapped or off-by-one probe reports 1000 as capped or 1001 as exact.
  it('estimates_exact_count_boundary', async () => {
    const base = Date.UTC(2026, 0, 1);
    await seedEstimateVersions(
      Array.from({ length: 1000 }, (_, index) => new Date(base + index)),
    );
    const exact = await count().expect(200);
    expect(exact.body).toMatchObject({ count: 1000, isCapped: false });

    await seedEstimateVersions([new Date(base + 5000)]);
    const capped = await count().expect(200);
    expect(capped.body).toMatchObject({ count: 1000, isCapped: true });
  });

  // Regression: the new count route or cursor mode bypassing `workshop.estimate.read`.
  it('403 list and count', async () => {
    const techBearer = await createMemberBearer(
      basePrisma,
      app.get(AuthService),
      tenant,
      'TECH',
    );
    await request(app.getHttpServer())
      .get(ESTIMATES)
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

  // AUT-3896: accounting reads the estimates of its own tenant and changes none of them.
  it('lets ACCOUNTING read but not send, decide or revise, within its tenant', async () => {
    await seedEstimateVersions([new Date()], WorkshopEstimateStatus.SENT);
    const version = await prisma.workshopEstimateVersion.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
      include: { estimate: true },
    });
    const accounting = await createSiteMemberBearer(
      basePrisma,
      app.get(AuthService),
      tenant,
      'ACCOUNTING',
      siteId,
    );
    const server = app.getHttpServer();
    const versionUrl = `${ESTIMATES}/${version.id}`;
    const orderUrl = `/api/workshop/orders/${version.estimate.workshop_order_id}/estimates`;

    const read = await request(server)
      .get(orderUrl)
      .set('Authorization', accounting)
      .expect(200);
    expect(read.body.data).toHaveLength(1);
    for (const url of [
      versionUrl,
      `${versionUrl}/follow-ups`,
      `${versionUrl}/signature-requests`,
      ESTIMATES,
    ]) {
      await request(server)
        .get(url)
        .set('Authorization', accounting)
        .expect(200);
    }
    const handshake = await request(server)
      .post('/api/auth/scope-context')
      .set('Authorization', accounting)
      .expect(200);
    for (const [url, query] of [
      [ESTIMATES, { pagination: 'cursor' }],
      [COUNT, {}],
    ] as const) {
      await request(server)
        .get(url)
        .query(query)
        .set('Authorization', accounting)
        .set(SCOPE_CONTEXT_HEADER, handshake.body.scopeContext as string)
        .expect(200);
    }
    // No PDF is stored for the seeded version: 404, not 403.
    await request(server)
      .get(`${versionUrl}/pdf`)
      .set('Authorization', accounting)
      .expect(404);

    for (const url of [
      `${versionUrl}/send`,
      `${versionUrl}/approve-advisor`,
      `${versionUrl}/follow-ups`,
      `${orderUrl}/revisions`,
    ]) {
      await request(server)
        .post(url)
        .set('Authorization', accounting)
        .send({})
        .expect(403);
    }

    const other = await createTestTenant(basePrisma, 'est-cursor-other');
    try {
      const foreign = await createSiteMemberBearer(
        basePrisma,
        app.get(AuthService),
        other,
        'ACCOUNTING',
        await resolveTestMainSiteId(
          createTenantAwarePrisma(basePrisma, other.tenantId),
          other.tenantId,
        ),
      );
      await request(server)
        .get(versionUrl)
        .set('Authorization', foreign)
        .expect(404);
    } finally {
      await cleanupTestTenantGraph(
        createTenantAwarePrisma(basePrisma, other.tenantId),
        other.tenantId,
      );
    }
  });

  // Regression: offset params silently mixed into a cursor chain.
  it('forbidden page param', async () => {
    const queries: Record<string, string>[] = [
      { page: '2' },
      { pageSize: '10' },
    ];
    for (const query of queries) {
      const response = await list(query).expect(400);
      expect(response.body.code).toBe('LIST_CURSOR_PARAM_FORBIDDEN');
    }
  });

  // Regression: cursor list or count served without, or with a stale, Scope Context (ADR-0038 §7).
  it('requires a matching scope context on list and count, legacy load-more mode unchanged', async () => {
    for (const call of [() => list({}, ''), () => count({}, '')]) {
      const response = await call().expect(428);
      expect(response.body.code).toBe('CONTEXT_REQUIRED');
    }
    const [payload, signature] = scopeContext.split('.');
    const tampered = `${payload}.${signature.slice(1)}x`;
    for (const call of [() => list({}, tampered), () => count({}, tampered)]) {
      const response = await call().expect(412);
      expect(response.body.code).toBe('CONTEXT_MISMATCH');
    }
    const legacy = await request(app.getHttpServer())
      .get(ESTIMATES)
      .set('Authorization', bearer)
      .expect(200);
    expect(legacy.body.meta).toMatchObject({
      page_size: 50,
      next_cursor: null,
    });
  });

  // AUT-2538: wrong paging input is a coded 400, never a quiet 200.
  describe('invalid input (AUT-2538)', () => {
    it.each([
      ['cursor mode', { pagination: 'cursor' }],
      ['load-more mode', {}],
    ])(
      'WHEN cursor=garbage THEN 400 LIST_CURSOR_INVALID (%s)',
      async (_name, mode) => {
        await seedEstimateVersions([new Date()]);
        const response = await request(app.getHttpServer())
          .get(ESTIMATES)
          .query({ ...mode, cursor: 'garbage' })
          .set('Authorization', bearer)
          .set(SCOPE_CONTEXT_HEADER, scopeContext);
        expect(response.status).toBe(400);
        expect(response.body.code).toBe('LIST_CURSOR_INVALID');
      },
    );

    it.each([
      ['cursor mode', { pagination: 'cursor' }],
      ['load-more mode', {}],
    ])(
      'WHEN limit is abc, 0 or -5 THEN 400 INVALID_PAGINATION (%s)',
      async (_name, mode) => {
        await seedEstimateVersions([new Date()]);
        for (const limit of ['abc', '0', '-5']) {
          const response = await request(app.getHttpServer())
            .get(ESTIMATES)
            .query({ ...mode, limit })
            .set('Authorization', bearer)
            .set(SCOPE_CONTEXT_HEADER, scopeContext);
          expect(response.status).toBe(400);
          expect(response.body.code).toBe('INVALID_PAGINATION');
        }
      },
    );

    it('WHEN limit=2 in load-more mode THEN the page holds 2 entries', async () => {
      await seedEstimateVersions([new Date(), new Date(), new Date()]);
      const response = await request(app.getHttpServer())
        .get(ESTIMATES)
        .query({ limit: '2' })
        .set('Authorization', bearer)
        .expect(200);
      expect(response.body.data).toHaveLength(2);
      expect(response.body.meta.page_size).toBe(2);
    });

    it('WHEN sentFrom=morgen THEN the message appears once and names sentFrom', async () => {
      const response = await request(app.getHttpServer())
        .get(ESTIMATES)
        .query({
          sentFrom: 'morgen',
          sentTo: new Date().toISOString().slice(0, 10),
        })
        .set('Authorization', bearer)
        .expect(400);
      expect(response.body.code).toBe('SENT_RANGE_INVALID');
      expect(response.body.field_issues).toEqual([
        { field: 'sentFrom', code: 'DATE_INVALID' },
      ]);
    });

    it('WHEN send targets an unknown id while sending is off THEN 404, never 503', async () => {
      const response = await request(app.getHttpServer())
        .post(`${ESTIMATES}/00000000-0000-4000-8000-000000000000/send`)
        .set('Authorization', bearer)
        .send({});
      expect(response.status).toBe(404);
      expect(response.body.code).toBe('ESTIMATE_VERSION_NOT_FOUND');
    });

    it('WHEN send targets a non-UUID THEN 404 RESOURCE_NOT_FOUND, never 503 (AUT-2621)', async () => {
      const response = await request(app.getHttpServer())
        .post(`${ESTIMATES}/not-a-uuid/send`)
        .set('Authorization', bearer)
        .send({});
      expect(response.status).toBe(404);
      expect(response.body.code).toBe('RESOURCE_NOT_FOUND');
    });

    it('WHEN /pdf is read before a PDF exists THEN 404 ESTIMATE_PDF_NOT_GENERATED', async () => {
      await seedEstimateVersions([new Date()]);
      const version = await prisma.workshopEstimateVersion.findFirstOrThrow({
        where: { tenant_id: tenant.tenantId },
        select: { id: true },
      });
      const response = await request(app.getHttpServer())
        .get(`${ESTIMATES}/${version.id}/pdf`)
        .set('Authorization', bearer);
      expect(response.status).toBe(404);
      expect(response.body.code).toBe('ESTIMATE_PDF_NOT_GENERATED');
    });
  });
});
