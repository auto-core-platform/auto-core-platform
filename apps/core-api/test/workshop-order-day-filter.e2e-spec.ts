import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const ORDERS = '/api/workshop/orders';
const COUNT = '/api/workshop/orders/capped-count';
const OPEN = 'SCHEDULED,INTAKE,IN_PROGRESS';

// One fixture clock: today's date as the site day. Tongatapu is UTC+13 all year (no DST).
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const SITE_DAY = new Date().toISOString().slice(0, 10);
const SITE_DAY_START = Date.parse(SITE_DAY) - 13 * HOUR_MS;
/** An instant relative to the start of the site day. */
const at = (offsetMs: number) => new Date(SITE_DAY_START + offsetMs);
const dayFromSiteDay = (offset: number) =>
  new Date(Date.parse(SITE_DAY) + offset * DAY_MS).toISOString().slice(0, 10);

// AUT-2872: a walk-in without appointment belongs to the day it was taken in, in the site time zone.
describe('Workshop orders of one day (AUT-2872 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let other: TestTenantResult;
  let bearer: string;
  let scopeContext: string;

  async function seed(
    target: TestTenantResult,
    siteId: string,
    orders: {
      order_number: string;
      createdAt: Date;
      scheduled_start_at?: Date;
      status?: 'SCHEDULED' | 'INTAKE';
    }[],
  ) {
    const db = createTenantAwarePrisma(basePrisma, target.tenantId);
    const vehicle = await db.vehicle.create({
      data: {
        tenant_id: target.tenantId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2021,
        vin: `WODAY${orders[0].order_number}`,
      },
    });
    await db.workshopOrder.createMany({
      data: orders.map(({ status = 'INTAKE', ...order }) => ({
        ...order,
        status,
        tenant_id: target.tenantId,
        site_id: siteId,
        vehicle_id: vehicle.id,
      })),
    });
  }

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'wo-day');
    other = await createTestTenant(basePrisma, 'wo-day-other');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    const siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    // The site day starts at 11:00 UTC of the day before and ends at 11:00 UTC.
    const main = await prisma.site.update({
      where: { id: siteId },
      data: { timezone: 'Pacific/Tongatapu' },
    });
    const branch = await prisma.site.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: main.legal_entity_id,
        name: 'Filiale',
        code: 'F2',
        timezone: 'Europe/Vienna',
        slot_minutes: 30,
        holiday_country_iso: 'AT',
      },
    });
    await seed(tenant, siteId, [
      { order_number: 'WALKIN-FIRST', createdAt: at(0) },
      { order_number: 'WALKIN-LAST', createdAt: at(DAY_MS - 1) },
      { order_number: 'WALKIN-BEFORE', createdAt: at(-1) },
      { order_number: 'WALKIN-AFTER', createdAt: at(DAY_MS) },
      {
        order_number: 'PLANNED',
        createdAt: at(-12 * DAY_MS),
        scheduled_start_at: at(9 * HOUR_MS),
        status: 'SCHEDULED',
      },
      {
        order_number: 'PLANNED-LATER',
        createdAt: at(9 * HOUR_MS),
        scheduled_start_at: at(5 * DAY_MS),
      },
      {
        order_number: 'UNDATED-BOOKING',
        createdAt: at(9 * HOUR_MS),
        status: 'SCHEDULED',
      },
    ]);
    await seed(tenant, branch.id, [
      { order_number: 'OTHER-SITE', createdAt: at(9 * HOUR_MS) },
    ]);
    const otherPrisma = createTenantAwarePrisma(basePrisma, other.tenantId);
    await seed(
      other,
      await resolveTestMainSiteId(otherPrisma, other.tenantId),
      [{ order_number: 'OTHER-TENANT', createdAt: at(9 * HOUR_MS) }],
    );
    bearer = `Bearer ${createTestAuthToken(app.get(AuthService), tenant, {
      auth_time: 1_700_000_000,
    })}`;
    const handshake = await request(app.getHttpServer())
      .post('/api/auth/scope-context')
      .set('Authorization', bearer)
      .expect(200);
    scopeContext = handshake.body.scopeContext as string;
  });

  afterAll(async () => {
    for (const target of [tenant, other]) {
      await cleanupTestTenantGraph(
        createTenantAwarePrisma(basePrisma, target.tenantId),
        target.tenantId,
      );
    }
    await teardownTestApp(app, basePrisma);
  });

  function get(path: string, query: Record<string, string>) {
    return request(app.getHttpServer())
      .get(path)
      .query({ statuses: OPEN, ...query })
      .set('Authorization', bearer)
      .set(SCOPE_CONTEXT_HEADER, scopeContext);
  }

  const numbers = (body: { data: { order_number: string }[] }) =>
    body.data.map((order) => order.order_number).sort();

  it('offset list, cursor list and count hold the appointments and walk-ins of the site day', async () => {
    const expected = ['PLANNED', 'WALKIN-FIRST', 'WALKIN-LAST'];
    const query = { workshopDay: SITE_DAY };

    const offset = await get(ORDERS, query).expect(200);
    expect(numbers(offset.body)).toEqual(expected);
    expect(offset.body.meta.total).toBe(3);

    const cursor = await get(ORDERS, {
      ...query,
      pagination: 'cursor',
    }).expect(200);
    expect(numbers(cursor.body)).toEqual(expected);

    const count = await get(COUNT, query).expect(200);
    expect(count.body).toMatchObject({ count: 3, isCapped: false });
  });

  it('a day without orders is empty', async () => {
    const response = await get(ORDERS, {
      workshopDay: dayFromSiteDay(30),
    }).expect(200);
    expect(response.body.data).toEqual([]);
    expect(response.body.meta.total).toBe(0);
  });

  it('rejects a malformed or impossible day', async () => {
    // `today` is the one word the API takes: it resolves it in the site time zone.
    await get(ORDERS, { workshopDay: 'today' }).expect(200);
    await get(ORDERS, { workshopDay: 'yesterday' }).expect(400);
    await get(ORDERS, { workshopDay: `${SITE_DAY.slice(0, 4)}-02-30` }).expect(
      400,
    );
  });
});
