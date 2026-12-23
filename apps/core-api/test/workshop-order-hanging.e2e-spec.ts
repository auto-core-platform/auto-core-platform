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
const HOUR = 3_600_000;

/** AUT-4022: the due and waiting filters, the reason per row and the sort by duration. */
describe('Workshop orders that hang (AUT-4022 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let other: TestTenantResult;
  let siteId: string;
  let bearer: string;
  const now = Date.now();
  const at = (hours: number) => new Date(now + hours * HOUR);
  const dueBefore = at(12).toISOString();

  async function seed(
    number: string,
    data: {
      scheduledStartAt?: Date;
      pickup?: Date;
      status?: 'SCHEDULED' | 'IN_PROGRESS' | 'INVOICED';
      estimateSentAt?: Date;
      tenantId?: string;
      siteId?: string;
    } = {},
  ) {
    const tenantId = data.tenantId ?? tenant.tenantId;
    const db = createTenantAwarePrisma(basePrisma, tenantId);
    const vehicle = await db.vehicle.create({
      data: { tenant_id: tenantId, make: 'Skoda', model: number, year: 2021 },
    });
    const order = await db.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: data.siteId ?? siteId,
        order_number: number,
        vehicle_id: vehicle.id,
        status: data.status ?? 'SCHEDULED',
        scheduled_start_at: data.scheduledStartAt,
        pickup_promised_at: data.pickup,
      },
    });
    if (data.estimateSentAt) {
      const estimate = await db.workshopEstimate.create({
        data: {
          tenant_id: tenantId,
          site_id: data.siteId ?? siteId,
          workshop_order_id: order.id,
          estimate_number: `KV-${number}`,
          year: data.estimateSentAt.getUTCFullYear(),
        },
      });
      await db.workshopEstimateVersion.create({
        data: {
          tenant_id: tenantId,
          estimate_id: estimate.id,
          version: 1,
          status: 'SENT',
          sent_at: data.estimateSentAt,
        },
      });
    }
  }

  const list = (query: Record<string, string>) =>
    request(app.getHttpServer())
      .get(ORDERS)
      .query({ statuses: 'SCHEDULED,INTAKE,IN_PROGRESS', ...query })
      .set('Authorization', bearer)
      .expect(200);

  const numbers = (body: { data: Array<{ order_number: string }> }) =>
    body.data.map((order) => order.order_number);

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'wo-hanging');
    other = await createTestTenant(basePrisma, 'wo-hanging-other');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    bearer = `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`;
    const legalEntity = await prisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
    });
    const secondSite = await prisma.site.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: legalEntity.id,
        code: 'HANG2',
        name: 'Second site',
      },
    });

    await seed('WO-PICKUP-LATE', { pickup: at(-18) });
    await seed('WO-PICKUP-TODAY', { pickup: at(5) });
    await seed('WO-PLANNED-PAST', { scheduledStartAt: at(-30) });
    await seed('WO-FUTURE', { scheduledStartAt: at(72), pickup: at(80) });
    await seed('WO-KVA', { estimateSentAt: at(-48) });
    await seed('WO-BILLED', { status: 'INVOICED', pickup: at(-40) });
    await seed('WO-OTHER-SITE', {
      pickup: at(-18),
      estimateSentAt: at(-48),
      siteId: secondSite.id,
    });
    await seed('WO-OTHER-TENANT', {
      pickup: at(-18),
      estimateSentAt: at(-48),
      tenantId: other.tenantId,
      siteId: await resolveTestMainSiteId(
        createTenantAwarePrisma(basePrisma, other.tenantId),
        other.tenantId,
      ),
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

  it('lists past appointments and pickups up to the instant as due, for this site only', async () => {
    const { body } = await list({ dueBefore });
    expect(numbers(body).sort()).toEqual([
      'WO-PICKUP-LATE',
      'WO-PICKUP-TODAY',
      'WO-PLANNED-PAST',
    ]);
    expect(body.meta.total).toBe(3);
  });

  it('counts a sent, unanswered estimate as waiting, for this site only', async () => {
    const { body } = await list({ waitingTasks: 'true' });
    expect(numbers(body)).toEqual(['WO-KVA']);
    expect(body.data[0].blocker).toMatchObject({
      kind: 'AWAITING_APPROVAL',
      since: at(-48).toISOString(),
    });
  });

  it('sorts by duration across pages and puts orders without a reason last', async () => {
    const query = {
      statuses: 'SCHEDULED,INVOICED',
      sortField: 'blockerSince',
      sortDirection: 'asc',
      pageSize: '3',
    };
    const first = await list({ ...query, page: '1' });
    expect(numbers(first.body).slice(0, 2)).toEqual([
      'WO-KVA',
      'WO-PICKUP-LATE',
    ]);
    const second = await list({ ...query, page: '2' });
    expect(numbers(second.body).at(-1)).toBe('WO-BILLED');
    expect(second.body.data.at(-1).blocker).toBeNull();
    expect(second.body.meta.total).toBe(6);
    expect(
      new Set([...numbers(first.body), ...numbers(second.body)]).size,
    ).toBe(6);
  });

  it('rejects a malformed due instant', async () => {
    await request(app.getHttpServer())
      .get(ORDERS)
      .query({ dueBefore: 'today' })
      .set('Authorization', bearer)
      .expect(400);
  });
});
