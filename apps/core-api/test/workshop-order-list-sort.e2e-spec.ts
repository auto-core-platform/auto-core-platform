import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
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

/** AUT-4025: sort by appointment, mechanic and plate, and the mechanic filter. */
describe('Workshop order list sorts and mechanic filter (AUT-4025 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let other: TestTenantResult;
  let siteId: string;
  let bearer: string;
  let anna: string;
  let lukas: string;
  let foreignMechanic: string;

  async function createMechanic(tenantId: string, name: string) {
    const db = createTenantAwarePrisma(basePrisma, tenantId);
    const employee = await db.employee.create({
      data: {
        tenant_id: tenantId,
        name,
        role: 'MECHANIC',
      },
    });
    return employee.id;
  }

  async function seed(
    number: string,
    data: {
      plate?: string | null;
      start?: string;
      mechanicId?: string;
      tenantId?: string;
    },
  ) {
    const tenantId = data.tenantId ?? tenant.tenantId;
    const db = createTenantAwarePrisma(basePrisma, tenantId);
    const vehicle = await db.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Skoda',
        model: number,
        year: 2021,
        plate: data.plate ?? null,
      },
    });
    await db.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id:
          tenantId === tenant.tenantId
            ? siteId
            : await resolveTestMainSiteId(db, tenantId),
        order_number: number,
        vehicle_id: vehicle.id,
        status: 'SCHEDULED',
        scheduled_start_at: data.start,
        mechanic_id: data.mechanicId,
      },
    });
  }

  const get = (query: Record<string, string>) =>
    request(app.getHttpServer())
      .get(ORDERS)
      .query(query)
      .set('Authorization', bearer);

  const numbers = (body: { data: Array<{ order_number: string }> }) =>
    body.data.map((order) => order.order_number);

  /** Both pages of two rows each, so the empty values are seen across a page boundary. */
  async function sorted(sortField: string, sortDirection: 'asc' | 'desc') {
    const pages = await Promise.all(
      ['1', '2'].map((page) =>
        get({ sortField, sortDirection, page, pageSize: '2' }).expect(200),
      ),
    );
    expect(pages[0].body.meta.total).toBe(4);
    return pages.flatMap((response) => numbers(response.body));
  }

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'wo-sort');
    other = await createTestTenant(basePrisma, 'wo-sort-other');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    bearer = `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`;
    anna = await createMechanic(tenant.tenantId, 'Anna');
    lukas = await createMechanic(tenant.tenantId, 'Lukas');
    foreignMechanic = await createMechanic(other.tenantId, 'Fremd');

    // Fixed literals: these dates are only compared with each other.
    await seed('WO-A', {
      plate: 'W-100A',
      start: '2026-03-02T08:00:00Z',
      mechanicId: lukas,
    });
    await seed('WO-B', {
      plate: 'W-200B',
      start: '2026-03-01T08:00:00Z',
      mechanicId: anna,
    });
    await seed('WO-EMPTY-PLATE', { plate: '' });
    await seed('WO-NOTHING', { plate: null });
    await seed('WO-FOREIGN', {
      plate: 'A-1',
      start: '2026-01-01T08:00:00Z',
      mechanicId: foreignMechanic,
      tenantId: other.tenantId,
    });
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await cleanupTestTenantGraph(
      createTenantAwarePrisma(basePrisma, other.tenantId),
      other.tenantId,
    );
    await teardownTestApp(app, basePrisma);
  });

  it.each([
    ['scheduledStartAt', 'asc', ['WO-B', 'WO-A']],
    ['scheduledStartAt', 'desc', ['WO-A', 'WO-B']],
    ['mechanicId', 'asc', ['WO-B', 'WO-A']],
    ['mechanicId', 'desc', ['WO-A', 'WO-B']],
    ['plate', 'asc', ['WO-A', 'WO-B']],
    ['plate', 'desc', ['WO-B', 'WO-A']],
  ] as const)(
    'sorts by %s %s across pages with empty values last',
    async (sortField, direction, withValue) => {
      const result = await sorted(sortField, direction);
      expect(result.slice(0, 2)).toEqual(withValue);
      expect(result.slice(2).sort()).toEqual(['WO-EMPTY-PLATE', 'WO-NOTHING']);
    },
  );

  it('filters by mechanic, without mechanic, and both, for this tenant only', async () => {
    const filtered = async (mechanicIds: string) => {
      const { body } = await get({ mechanicIds }).expect(200);
      expect(body.meta.total).toBe(body.data.length);
      return numbers(body).sort();
    };
    expect(await filtered(lukas)).toEqual(['WO-A']);
    expect(await filtered('none')).toEqual(['WO-EMPTY-PLATE', 'WO-NOTHING']);
    expect(await filtered(`${anna},none`)).toEqual([
      'WO-B',
      'WO-EMPTY-PLATE',
      'WO-NOTHING',
    ]);
    expect(await filtered(foreignMechanic)).toEqual([]);
  });

  it('rejects a mechanic filter that is no id', async () => {
    await get({ mechanicIds: 'lukas' }).expect(400);
  });

  it('rejects an unknown sort field with its code', async () => {
    const { body } = await get({ sortField: 'foo' }).expect(400);
    expect(body.code).toBe('LIST_SORT_UNSUPPORTED');
  });
});
