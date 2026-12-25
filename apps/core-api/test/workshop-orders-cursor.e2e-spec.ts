import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { decodeListCursor } from '../src/common/list-cursor/list-cursor.codec.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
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

const ORDERS = '/api/workshop/orders';
const COUNT = '/api/workshop/orders/capped-count';

describe('Workshop orders cursor list (AUT-956 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let siteId: string;
  let vehicleId: string;
  let bearer: string;
  let scopeContext: string;
  let orderSeq = 0;
  const originalTz = process.env.TZ;

  beforeAll(async () => {
    // Scenario 1 runs under a non-UTC runtime (Node re-reads TZ when it is assigned).
    process.env.TZ = 'Pacific/Auckland';
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'wo-cursor');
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
        vin: 'WOCURSORE2E000001',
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

  async function seedOrders(createdAts: Date[]) {
    await prisma.workshopOrder.createMany({
      data: createdAts.map((createdAt) => ({
        tenant_id: tenant.tenantId,
        site_id: siteId,
        order_number: `WO-CUR-${++orderSeq}`,
        vehicle_id: vehicleId,
        odometer: 1000,
        fuel_level: 50,
        createdAt,
      })),
    });
  }

  function list(query: Record<string, string>, context = scopeContext) {
    return request(app.getHttpServer())
      .get(ORDERS)
      .query({ pagination: 'cursor', ...query })
      .set('Authorization', bearer)
      .set(SCOPE_CONTEXT_HEADER, context);
  }

  function count(context = scopeContext) {
    return request(app.getHttpServer())
      .get(COUNT)
      .set('Authorization', bearer)
      .set(SCOPE_CONTEXT_HEADER, context);
  }

  // Regression: a local-time or second-precision cursor value skips or repeats rows that share a createdAt.
  it('workshopOrders_static_timestamp_roundtrip', async () => {
    const tiedLate = new Date('2026-03-29T00:30:00.120Z');
    const tiedEarly = new Date('2026-03-28T23:59:59.999Z');
    await seedOrders([
      tiedLate,
      tiedLate,
      tiedLate,
      tiedEarly,
      tiedEarly,
      new Date('2026-01-01T00:00:00.001Z'),
      new Date('2026-06-01T12:00:00.000Z'),
    ]);
    const stored = await prisma.workshopOrder.findMany({
      where: { tenant_id: tenant.tenantId },
      select: { id: true, createdAt: true },
    });
    const byTuple = (direction: 1 | -1) =>
      [...stored]
        .sort(
          (a, b) =>
            direction * (a.createdAt.getTime() - b.createdAt.getTime()) ||
            direction * (a.id < b.id ? -1 : 1),
        )
        .map((row) => row.id);
    const createdAtById = new Map(
      stored.map((row) => [row.id, row.createdAt.toISOString()]),
    );

    for (const [sortDirection, expected] of [
      ['desc', byTuple(-1)],
      ['asc', byTuple(1)],
    ] as const) {
      const seen: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await list({
          sortField: 'createdAt',
          sortDirection,
          limit: '2',
          ...(cursor ? { cursor } : {}),
        }).expect(200);
        const ids = (page.body.data as { id: string }[]).map((row) => row.id);
        seen.push(...ids);
        cursor = page.body.meta.nextCursor ?? undefined;
        if (cursor) {
          const decoded = decodeListCursor(cursor);
          expect(decoded?.id).toBe(ids.at(-1));
          expect(decoded?.sv).toBe(createdAtById.get(ids.at(-1)!));
        }
      } while (cursor);
      expect(seen).toEqual(expected);
    }
  });

  // Regression: an uncapped or off-by-one probe reports 1000 as capped or 1001 as exact.
  it('workshopOrders_exact_count_boundary', async () => {
    const base = Date.UTC(2026, 0, 1);
    await seedOrders(
      Array.from({ length: 1000 }, (_, index) => new Date(base + index)),
    );
    const exact = await count().expect(200);
    expect(exact.body).toMatchObject({ count: 1000, isCapped: false });

    await seedOrders([new Date(base + 5000)]);
    const capped = await count().expect(200);
    expect(capped.body).toMatchObject({ count: 1000, isCapped: true });
  });

  // Regression: the new count route or cursor mode bypassing `workshop.order.read`.
  it('403 list and count', async () => {
    const techBearer = await createMemberBearer(
      basePrisma,
      app.get(AuthService),
      tenant,
      'TECH',
    );
    await request(app.getHttpServer())
      .get(ORDERS)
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

  // Regression: missing active site returned HTTP_422 instead of ACTIVE_SITE_REQUIRED or lost to 428.
  it('returns 422 ACTIVE_SITE_REQUIRED on list and count before scope-context checks', async () => {
    const user = await basePrisma.user.findFirstOrThrow({
      where: { firebaseUid: tenant.firebaseUid },
    });
    const previousSiteId = user.active_site_id;
    await basePrisma.user.update({
      where: { id: user.id },
      data: { active_site_id: null },
    });
    try {
      for (const call of [
        () => list({}),
        () => list({}, ''),
        () => count(),
        () => count(''),
      ]) {
        const response = await call().expect(422);
        expect(response.body.code).toBe('ACTIVE_SITE_REQUIRED');
      }
    } finally {
      await basePrisma.user.update({
        where: { id: user.id },
        data: { active_site_id: previousSiteId },
      });
    }
  });

  // Regression: cursor list or count served without, or with a stale, Scope Context (ADR-0038 §7).
  it('requires a matching scope context on list and count, offset mode unchanged', async () => {
    for (const call of [() => list({}, ''), () => count('')]) {
      const response = await call().expect(428);
      expect(response.body.code).toBe('CONTEXT_REQUIRED');
    }
    const [payload, signature] = scopeContext.split('.');
    const tampered = `${payload}.${signature.slice(1)}x`;
    for (const call of [() => list({}, tampered), () => count(tampered)]) {
      const response = await call().expect(412);
      expect(response.body.code).toBe('CONTEXT_MISMATCH');
    }
    const offset = await request(app.getHttpServer())
      .get(ORDERS)
      .set('Authorization', bearer)
      .expect(200);
    expect(offset.body.meta).toMatchObject({ page: 1, pageSize: 50 });
  });

  // Regression: GET /workshop/orders?vehicleId= returns orders of other vehicles or closed/cancelled orders (AUT-1127).
  it('filters live orders by vehicleId and excludes other vehicles and closed/cancelled orders', async () => {
    const otherVehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        make: 'VW',
        model: 'Golf',
        year: 2022,
        vin: 'WOCURSORE2E000002',
      },
    });
    const liveOrder = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        order_number: 'WO-2026-0074',
        vehicle_id: vehicleId,
        status: 'INTAKE',
        odometer: 1000,
        fuel_level: 50,
      },
    });
    await prisma.workshopOrder.createMany({
      data: [
        {
          tenant_id: tenant.tenantId,
          site_id: siteId,
          order_number: 'WO-2026-0075',
          vehicle_id: vehicleId,
          status: 'COMPLETED',
          odometer: 1000,
          fuel_level: 50,
        },
        {
          tenant_id: tenant.tenantId,
          site_id: siteId,
          order_number: 'WO-2026-0076',
          vehicle_id: vehicleId,
          status: 'INVOICED',
          odometer: 1000,
          fuel_level: 50,
        },
        {
          tenant_id: tenant.tenantId,
          site_id: siteId,
          order_number: 'WO-2026-0077',
          vehicle_id: otherVehicle.id,
          status: 'INTAKE',
          odometer: 1000,
          fuel_level: 50,
        },
      ],
    });

    const offsetRes = await request(app.getHttpServer())
      .get(ORDERS)
      .query({ vehicleId })
      .set('Authorization', bearer)
      .expect(200);
    expect(offsetRes.body.data.map((row: { id: string }) => row.id)).toEqual([
      liveOrder.id,
    ]);

    const cursorRes = await list({ vehicleId }).expect(200);
    expect(cursorRes.body.data.map((row: { id: string }) => row.id)).toEqual([
      liveOrder.id,
    ]);

    const countRes = await request(app.getHttpServer())
      .get(COUNT)
      .query({ vehicleId })
      .set('Authorization', bearer)
      .set(SCOPE_CONTEXT_HEADER, scopeContext)
      .expect(200);
    expect(countRes.body).toMatchObject({ count: 1, isCapped: false });
  });

  it('returns the order with the exact number in any status, and only with matchExactNumber (AUT-4021)', async () => {
    await prisma.workshopOrder.createMany({
      data: (['INVOICED', 'COMPLETED'] as const).map((status, index) => ({
        tenant_id: tenant.tenantId,
        site_id: siteId,
        order_number: `WO-2026-006${index + 5}`,
        vehicle_id: vehicleId,
        status,
        odometer: 1000,
        fuel_level: 50,
      })),
    });
    const open = { statuses: 'SCHEDULED,INTAKE,IN_PROGRESS' };
    const exact = { ...open, search: 'wo-2026-0065', matchExactNumber: 'true' };
    const numbers = (body: { data: { order_number: string }[] }) =>
      body.data.map((row) => row.order_number);

    const cursor = await list(exact).expect(200);
    expect(numbers(cursor.body)).toEqual(['WO-2026-0065']);
    const counted = await count().query(exact).expect(200);
    expect(counted.body.count).toBe(1);
    const offset = await request(app.getHttpServer())
      .get(ORDERS)
      .query({ ...exact, sortField: 'order_number' })
      .set('Authorization', bearer)
      .expect(200);
    expect(numbers(offset.body)).toEqual(['WO-2026-0065']);

    const withoutOptIn = await list({ ...open, search: 'WO-2026-0065' }).expect(200);
    expect(withoutOptIn.body.data).toEqual([]);
    const partial = await list({ ...exact, search: 'WO-2026-006' }).expect(200);
    expect(partial.body.data).toEqual([]);
    const wildcard = await list({ ...exact, search: 'WO-2026-006_' }).expect(200);
    expect(wildcard.body.data).toEqual([]);
  });

  // Regression: the pickup count includes another site or tenant, a handed over car or another day (AUT-2860).
  it('counts and lists only owed pickups of the range at the active site', async () => {
    const mainSite = await prisma.site.findFirstOrThrow({
      where: { id: siteId, tenant_id: tenant.tenantId },
    });
    const otherSite = await prisma.site.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: mainSite.legal_entity_id,
        code: 'PICK-2',
        name: 'Pickup Nebenstandort',
        timezone: mainSite.timezone,
        holiday_country_iso: mainSite.holiday_country_iso,
        is_active: true,
      },
    });
    const otherTenant = await createTestTenant(basePrisma, 'wo-pickup-other');
    const otherPrisma = createTenantAwarePrisma(basePrisma, otherTenant.tenantId);
    try {
      const otherTenantSiteId = await resolveTestMainSiteId(
        otherPrisma,
        otherTenant.tenantId,
      );
      const otherVehicle = await otherPrisma.vehicle.create({
        data: {
          tenant_id: otherTenant.tenantId,
          make: 'VW',
          model: 'Golf',
          year: 2022,
          vin: 'WOPICKUPE2E000001',
        },
      });
      // Any 24 hour range: the filter is half-open on the stored instants, not tied to "today".
      const dayMs = 86_400_000;
      const from = new Date(Date.now());
      const before = new Date(from.getTime() + dayMs);
      const inside = new Date(from.getTime() + dayMs / 2);
      const base = {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        vehicle_id: vehicleId,
        odometer: 1000,
        fuel_level: 50,
        status: 'COMPLETED' as const,
        pickup_promised_at: inside,
      };
      await prisma.workshopOrder.createMany({
        data: [
          { ...base, order_number: 'WO-PICK-OWED' },
          { ...base, order_number: 'WO-PICK-FROM', pickup_promised_at: from },
          { ...base, order_number: 'WO-PICK-NEXT', pickup_promised_at: before },
          { ...base, order_number: 'WO-PICK-GONE', vehicle_handed_over_at: inside },
          { ...base, order_number: 'WO-PICK-SITE', site_id: otherSite.id },
        ],
      });
      await otherPrisma.workshopOrder.create({
        data: {
          ...base,
          tenant_id: otherTenant.tenantId,
          site_id: otherTenantSiteId,
          vehicle_id: otherVehicle.id,
          order_number: 'WO-PICK-TENANT',
        },
      });
      const query = {
        statuses: 'COMPLETED',
        pickupFrom: from.toISOString(),
        pickupBefore: before.toISOString(),
      };

      const offset = await request(app.getHttpServer())
        .get(ORDERS)
        .query(query)
        .set('Authorization', bearer)
        .expect(200);
      const numbers = (offset.body.data as { order_number: string }[])
        .map((row) => row.order_number)
        .sort();
      expect(numbers).toEqual(['WO-PICK-FROM', 'WO-PICK-OWED']);
      expect(offset.body.meta.total).toBe(2);
      const cursor = await list(query).expect(200);
      expect(cursor.body.data).toHaveLength(2);
      const counted = await count().query(query).expect(200);
      expect(counted.body.count).toBe(2);
      await list({ pickupFrom: 'heute' }).expect(400);
    } finally {
      await prisma.workshopOrder.deleteMany({
        where: { tenant_id: tenant.tenantId },
      });
      await cleanupTestTenantGraph(otherPrisma, otherTenant.tenantId);
    }
  });
});
