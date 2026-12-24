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
  const dueToday = { workshopDay: 'today', includeDue: 'true' };

  async function seed(
    number: string,
    data: {
      scheduledStartAt?: Date;
      pickup?: Date;
      status?: 'SCHEDULED' | 'IN_PROGRESS' | 'INVOICED';
      estimateSentAt?: Date;
      createdAt?: Date;
      waitingPartsSince?: Date;
      plannedPartSince?: Date;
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
        createdAt: data.createdAt,
      },
    });
    if (data.waitingPartsSince) {
      await db.workshopTask.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: order.id,
          title: number,
          status: 'WAITING_PARTS',
          status_changed_at: data.waitingPartsSince,
        },
      });
    }
    if (data.plannedPartSince) {
      const task = await db.workshopTask.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: order.id,
          title: number,
        },
      });
      // The database allows PENDING_PICK only on a part linked to the catalogue.
      const part = await db.catalogItem.create({
        data: {
          tenant_id: tenantId,
          sku: number,
          name: number,
          retail_price: 10,
        },
      });
      await db.workshopTaskLineItem.create({
        data: {
          tenant_id: tenantId,
          workshop_task_id: task.id,
          type: 'PART',
          part_execution_status: 'PENDING_PICK',
          catalog_item_id: part.id,
          item_no: part.sku,
          description: number,
          quantity: 1,
          unit_price: 10,
          createdAt: data.plannedPartSince,
        },
      });
    }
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
    await seed('WO-PICKUP-TODAY', { pickup: at(0) });
    await seed('WO-PLANNED-PAST', { scheduledStartAt: at(-30) });
    // Booked three weeks ago for later: nothing waits yet.
    await seed('WO-FUTURE', {
      scheduledStartAt: at(72),
      pickup: at(80),
      createdAt: at(-500),
      plannedPartSince: at(-500),
    });
    await seed('WO-PARTS', {
      waitingPartsSince: at(-144),
    });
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

  it('lists past appointments and pickups up to today as due, for this site only', async () => {
    const { body } = await list(dueToday);
    expect(numbers(body).sort()).toEqual([
      'WO-PICKUP-LATE',
      'WO-PICKUP-TODAY',
      'WO-PLANNED-PAST',
    ]);
    expect(body.meta.total).toBe(3);
  });

  it('counts a sent, unanswered estimate and a waiting task as waiting, for this site only', async () => {
    const { body } = await list({ waitingTasks: 'true' });
    expect(numbers(body).sort()).toEqual(['WO-KVA', 'WO-PARTS']);
    const blockerOf = (number: string) =>
      body.data.find(
        (order: { order_number: string }) => order.order_number === number,
      ).blocker;
    expect(blockerOf('WO-KVA')).toMatchObject({
      kind: 'AWAITING_APPROVAL',
      since: at(-48).toISOString(),
    });
  });

  // Regression: "updatedAt" restarted the wait on every goods receipt or part link (line_items_version).
  it('keeps the wait of a task across line-item writes and restarts it on a status change', async () => {
    const parts = async () => {
      const { body } = await list({ search: 'WO-PARTS' });
      return body.data[0].blocker;
    };
    const task = await prisma.workshopTask.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, title: 'WO-PARTS' },
    });
    await prisma.workshopTask.update({
      where: { id: task.id },
      data: { line_items_version: { increment: 1 } },
    });
    expect((await parts()).since).toBe(at(-144).toISOString());

    for (const status of ['IN_PROGRESS', 'WAITING_PARTS'] as const) {
      await prisma.workshopTask.update({
        where: { id: task.id },
        data: { status },
      });
    }
    expect(Date.parse((await parts()).since)).toBeGreaterThan(now - HOUR);
    await prisma.workshopTask.update({
      where: { id: task.id },
      data: { status_changed_at: at(-144) },
    });
  });

  it('sorts by duration across pages: waits first, then future appointments, then orders without a reason', async () => {
    const query = {
      statuses: 'SCHEDULED,INVOICED',
      sortField: 'blockerSince',
      sortDirection: 'asc',
      pageSize: '4',
    };
    const first = await list({ ...query, page: '1' });
    const second = await list({ ...query, page: '2' });
    const order = [...numbers(first.body), ...numbers(second.body)];
    // Parts for six days, estimate for two, appointment missed 30 h ago, pickup missed 18 h ago.
    expect(order.slice(0, 4)).toEqual([
      'WO-PARTS',
      'WO-KVA',
      'WO-PLANNED-PAST',
      'WO-PICKUP-LATE',
    ]);
    expect(order.slice(-2)).toEqual(['WO-FUTURE', 'WO-BILLED']);
    expect(new Set(order).size).toBe(7);
    expect(second.body.meta.total).toBe(7);
    expect(second.body.data.at(-1).blocker).toBeNull();
    expect(second.body.data.at(-2).blocker).toEqual({
      kind: 'PARTS_MISSING',
      since: null,
      count: 1,
    });
  });

  it('rejects a malformed due flag', async () => {
    await request(app.getHttpServer())
      .get(ORDERS)
      .query({ includeDue: 'yes' })
      .set('Authorization', bearer)
      .expect(400);
  });
});
