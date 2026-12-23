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
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Workshop order concurrent field changes (e2e, AUT-4018)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let siteId: string;
  let authToken: string;
  let authService: AuthService;
  let customerId: string;

  const api = () => request(app.getHttpServer());

  async function createIntakeOrder() {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customerId,
        make: 'VW',
        model: 'Polo',
        year: 2020,
        vin: `VIN-FIELD-STALE-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      },
    });
    const res = await api()
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId: vehicle.id,
        odometer: 12000,
        fuelLevel: 50,
        reportedIssue: 'Bremsen quietschen',
      })
      .expect(201);
    return res.body as { id: string };
  }

  function patch(orderId: string, body: object, token = authToken) {
    return api()
      .patch(`/api/workshop/orders/${orderId}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  }

  function stored(orderId: string) {
    return prisma.workshopOrder.findFirstOrThrow({
      where: { id: orderId },
      select: {
        reported_issue: true,
        notes: true,
        priority: true,
        pickup_promised_at: true,
      },
    });
  }

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    const testTenant = await createTestTenant(basePrisma, 'wo-field-stale');
    tenantId = testTenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    authService = app.get(AuthService);
    authToken = createTestAuthToken(authService, testTenant);

    const customer = await prisma.customer.create({
      data: {
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
        tenant_id: tenantId,
        first_name: 'Field',
        last_name: 'Stale',
        type: 'PRIVATE',
      },
    });
    customerId = customer.id;
  });

  afterAll(async () => {
    if (tenantId) {
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    await teardownTestApp(app, basePrisma);
  });

  it('refuses a text based on an outdated version with 409 and keeps the colleague text', async () => {
    const order = await createIntakeOrder();
    const theirs = 'Bremsen quietschen. BREMSEN OHNE WIRKUNG, nicht fahren!';
    await patch(order.id, {
      reportedIssue: theirs,
      expectedReportedIssue: 'Bremsen quietschen',
    }).expect(200);

    const res = await patch(order.id, {
      reportedIssue: 'Bremsen quietschen. Auspuff laut',
      expectedReportedIssue: 'Bremsen quietschen',
    }).expect(409);

    expect(res.body.code).toBe('WORKSHOP_ORDER_FIELD_STALE');
    expect((await stored(order.id)).reported_issue).toBe(theirs);
  });

  it('lets edits of different fields pass each other', async () => {
    const order = await createIntakeOrder();
    await patch(order.id, {
      reportedIssue: 'Neu',
      expectedReportedIssue: 'Bremsen quietschen',
    }).expect(200);
    await patch(order.id, { notes: 'Rückruf', expectedNotes: '' }).expect(200);
    await patch(order.id, {
      priority: 'URGENT',
      expectedPriority: null,
    }).expect(200);
    await patch(order.id, {
      pickupPromisedAt: '2031-03-04T15:00:00.000Z',
      expectedPickupPromisedAt: null,
    }).expect(200);

    const row = await stored(order.id);
    expect(row).toMatchObject({
      reported_issue: 'Neu',
      notes: 'Rückruf',
      priority: 'URGENT',
    });
    expect(row.pickup_promised_at?.toISOString()).toBe(
      '2031-03-04T15:00:00.000Z',
    );
  });

  it.each([
    ['notes', { notes: 'B', expectedNotes: '' }, { notes: 'A' }],
    [
      'priority',
      { priority: 'HIGH', expectedPriority: null },
      { priority: 'URGENT' },
    ],
    [
      'pickup time',
      {
        pickupPromisedAt: '2031-03-05T15:00:00.000Z',
        expectedPickupPromisedAt: null,
      },
      { pickupPromisedAt: '2031-03-04T15:00:00.000Z' },
    ],
  ])('refuses an outdated %s', async (_field, mine, theirs) => {
    const order = await createIntakeOrder();
    await patch(order.id, theirs).expect(200);
    const before = await stored(order.id);

    const res = await patch(order.id, mine).expect(409);

    expect(res.body.code).toBe('WORKSHOP_ORDER_FIELD_STALE');
    expect(await stored(order.id)).toEqual(before);
  });

  it('keeps last-write-wins for a client that sends no known value', async () => {
    const order = await createIntakeOrder();
    await patch(order.id, { notes: 'A' }).expect(200);
    await patch(order.id, { notes: 'B' }).expect(200);
    expect((await stored(order.id)).notes).toBe('B');
  });

  it('answers 404, not 409, to another tenant and changes nothing', async () => {
    const order = await createIntakeOrder();
    const other = await createTestTenant(basePrisma, 'wo-field-stale-other');
    try {
      await patch(
        order.id,
        { reportedIssue: 'Fremd', expectedReportedIssue: 'falsch' },
        createTestAuthToken(authService, other),
      ).expect(404);
      expect((await stored(order.id)).reported_issue).toBe(
        'Bremsen quietschen',
      );
    } finally {
      await cleanupTestTenantGraph(basePrisma, other.tenantId);
    }
  });
});
