import { createE2eApp } from './helpers/e2e-suite.js';
import { AuthService } from '../src/auth/auth.service.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

describe('Workshop order stale move (e2e, AUT-4121)', () => {
  let app: INestApplication;
  let authToken: string;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let foreignTenantId: string;
  let foreignToken: string;
  let bayId: string;
  let otherBayId: string;
  let orderId: string;
  let base: number;

  /** A two-hour window `day` days after the base Monday, `hour` hours after its 09:00 UTC. */
  const windowOn = (day: number, hour = 0) => {
    const start = base + day * DAY + hour * HOUR;
    return {
      scheduledStartAt: new Date(start).toISOString(),
      scheduledEndAt: new Date(start + 2 * HOUR).toISOString(),
    };
  };
  const seen = (window: ReturnType<typeof windowOn>, bay = bayId) => ({
    expectedBayId: bay,
    expectedScheduledStartAt: window.scheduledStartAt,
    expectedScheduledEndAt: window.scheduledEndAt,
  });
  const patch = (body: object, token = authToken) =>
    request(app.getHttpServer())
      .patch(`/api/workshop/orders/${orderId}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  const stored = () =>
    prisma.workshopOrder.findFirstOrThrow({
      where: { id: orderId, tenant_id: tenantId },
      select: {
        bay_id: true,
        scheduled_start_at: true,
        scheduled_end_at: true,
      },
    });
  const slot = (window: ReturnType<typeof windowOn>, bay = bayId) => ({
    bay_id: bay,
    scheduled_start_at: new Date(window.scheduledStartAt),
    scheduled_end_at: new Date(window.scheduledEndAt),
  });

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const testTenant = await createTestTenant(
      basePrisma,
      'workshop-stale-move',
    );
    tenantId = testTenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    authToken = createTestAuthToken(app.get(AuthService), testTenant);
    const foreign = await createTestTenant(
      basePrisma,
      'workshop-stale-foreign',
    );
    foreignTenantId = foreign.tenantId;
    foreignToken = createTestAuthToken(app.get(AuthService), foreign);

    const siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const stamp = Date.now();
    const createBay = (name: string, sortOrder: number) =>
      prisma.bay.create({
        data: {
          tenant_id: tenantId,
          name: `${name} ${stamp}`,
          is_active: true,
          sort_order: sortOrder,
          site_id: siteId,
        },
      });
    bayId = (await createBay('Stale bay', 1)).id;
    otherBayId = (await createBay('Other stale bay', 2)).id;
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Stale',
        last_name: 'Move',
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
        email: `stale-move-${stamp}@test.com`,
        type: 'PRIVATE',
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customer.id,
        make: 'VW',
        model: 'Stale move',
        year: 2023,
        vin: `VIN-STALE-MOVE-${stamp}`,
      },
    });
    // A Monday at least five weeks ahead: all offsets below stay on weekdays in the future.
    const ahead = new Date(stamp + 35 * DAY);
    base =
      Date.UTC(
        ahead.getUTCFullYear(),
        ahead.getUTCMonth(),
        ahead.getUTCDate() + ((8 - ahead.getUTCDay()) % 7),
      ) +
      9 * HOUR;
    const created = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId: customer.id,
        vehicleId: vehicle.id,
        status: 'SCHEDULED',
        bayId,
        ...windowOn(0),
      })
      .expect(201);
    orderId = created.body.id;
  });

  beforeEach(async () => {
    await patch({ bayId, ...windowOn(0) }).expect(200);
  });

  afterAll(async () => {
    if (tenantId) await cleanupTestTenantGraph(basePrisma, tenantId);
    if (foreignTenantId)
      await cleanupTestTenantGraph(basePrisma, foreignTenantId);
    await teardownTestApp(app, basePrisma);
  });

  it('WHEN two people move from the same view THEN the second gets 409 naming the current appointment', async () => {
    await patch({ bayId, ...windowOn(1), ...seen(windowOn(0)) }).expect(200);

    const res = await patch({
      bayId,
      ...windowOn(2),
      ...seen(windowOn(0)),
    }).expect(409);

    expect(res.body).toMatchObject({
      code: 'WORKSHOP_SCHEDULE_CHANGED',
      bayId,
      startAt: windowOn(1).scheduledStartAt,
      endAt: windowOn(1).scheduledEndAt,
    });
    expect(await stored()).toEqual(slot(windowOn(1)));
  });

  it('WHEN two moves from the same view arrive at once THEN exactly one wins', async () => {
    const responses = await Promise.all(
      [1, 2].map((day) =>
        patch({ bayId, ...windowOn(day), ...seen(windowOn(0)) }),
      ),
    );

    expect(responses.map((res) => res.status).sort()).toEqual([200, 409]);
  });

  it('WHEN a colleague moved it after my move THEN my undo gets 409 and keeps theirs', async () => {
    await patch({
      bayId: otherBayId,
      ...windowOn(0),
      ...seen(windowOn(0)),
    }).expect(200);
    await patch({
      bayId: otherBayId,
      ...windowOn(3, 3),
      ...seen(windowOn(0), otherBayId),
    }).expect(200);

    const res = await patch({
      bayId,
      ...windowOn(0),
      ...seen(windowOn(0), otherBayId),
    }).expect(409);

    expect(res.body.code).toBe('WORKSHOP_SCHEDULE_CHANGED');
    expect(await stored()).toEqual(slot(windowOn(3, 3), otherBayId));
  });

  it('WHEN only the bay changed in between THEN a stale move gets 409', async () => {
    await patch({ bayId: otherBayId }).expect(200);

    await patch({ bayId, ...windowOn(1), ...seen(windowOn(0)) }).expect(409);
    expect(await stored()).toEqual(slot(windowOn(0), otherBayId));
  });

  it('WHEN the caller saw no window but the order has one THEN 409', async () => {
    await patch({
      bayId,
      ...windowOn(1),
      expectedBayId: bayId,
      expectedScheduledStartAt: null,
      expectedScheduledEndAt: null,
    }).expect(409);
  });

  it('WHEN no expected appointment is sent THEN the move is written as before', async () => {
    await patch({ bayId, ...windowOn(1) }).expect(200);
    expect(await stored()).toEqual(slot(windowOn(1)));
  });

  it('WHEN another tenant sends a stale move THEN 404 without any appointment detail', async () => {
    const res = await patch(
      { bayId, ...windowOn(2), ...seen(windowOn(1)) },
      foreignToken,
    ).expect(404);

    expect(res.body.startAt).toBeUndefined();
    expect(await stored()).toEqual(slot(windowOn(0)));
  });
});
