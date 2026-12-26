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
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Second open order for a vehicle (AUT-4395)', () => {
  let app: INestApplication;
  let authToken: string;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let customerId: string;

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'workshop-second-order');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    authToken = createTestAuthToken(app.get(AuthService), tenant);
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        type: 'PRIVATE',
        first_name: 'Second',
        last_name: 'Order',
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
      },
    });
    customerId = customer.id;
  });

  afterAll(async () => {
    if (tenantId) await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app, basePrisma);
  });

  const newVehicle = (plate: string) =>
    prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customerId,
        make: 'VW',
        model: 'Golf',
        year: 2021,
        plate,
        vin: `VIN-${plate}-${Date.now()}`,
      },
    });

  const intake = (vehicleId: string, extra: object = {}) =>
    request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId,
        odometer: 1000,
        fuelLevel: 50,
        ...extra,
      });

  const get = (path: string) =>
    request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

  it('WHEN the open order is confirmed THEN a second one is created, and search and board show both', async () => {
    const vehicle = await newVehicle('W-SECOND1');
    const first = await intake(vehicle.id).expect(201);

    const refused = await intake(vehicle.id).expect(409);
    expect(refused.body).toMatchObject({
      code: 'VEHICLE_HAS_ACTIVE_ORDER',
      orderId: first.body.id,
      orderNumber: first.body.order_number,
    });

    const confirmedOpenOrderIds = [first.body.id];
    const second = await intake(vehicle.id, { confirmedOpenOrderIds }).expect(
      201,
    );
    expect(second.body.id).not.toBe(first.body.id);

    // The same confirmed request again is a double creation: it names the order nobody was warned about.
    const repeated = await intake(vehicle.id, { confirmedOpenOrderIds }).expect(
      409,
    );
    expect(repeated.body.orderId).toBe(second.body.id);
    expect(
      await prisma.workshopOrder.count({
        where: { tenant_id: tenantId, vehicle_id: vehicle.id },
      }),
    ).toBe(2);

    const search = await get('/api/workshop/search?q=W-SECOND1');
    const hit = search.body.data.vehicles[0];
    expect(
      hit.active_orders.map((order: { id: string }) => order.id).sort(),
    ).toEqual([first.body.id, second.body.id].sort());
    expect(hit.active_order.id).toBe(hit.active_orders[0].id);

    const board = await get('/api/workshop/board/active');
    expect(board.body.data.map((order: { id: string }) => order.id)).toEqual(
      expect.arrayContaining([first.body.id, second.body.id]),
    );
  });

  it('WHEN two identical first intakes race THEN only one order is created', async () => {
    const vehicle = await newVehicle('W-SECOND2');
    const answers = await Promise.all([intake(vehicle.id), intake(vehicle.id)]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([201, 409]);
  });

  it('WHEN an appointment falls on the day of an open order THEN it needs the confirmation too', async () => {
    const vehicle = await newVehicle('W-SECOND3');
    const first = await intake(vehicle.id).expect(201);
    const appointment = {
      customerId,
      vehicleId: vehicle.id,
      status: 'SCHEDULED',
      // Starts now, so it lies on today (in the site's time zone) like the open order, whenever the test runs.
      scheduledStartAt: new Date().toISOString(),
      scheduledEndAt: new Date(Date.now() + 60 * 60_000).toISOString(),
      allowPastStart: true,
    };
    const book = (extra: object) =>
      request(app.getHttpServer())
        .post('/api/workshop/orders')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ ...appointment, ...extra });

    const refused = await book({}).expect(409);
    expect(refused.body.orderId).toBe(first.body.id);
    await book({ confirmedOpenOrderIds: [first.body.id] }).expect(201);
  });

  it('WHEN the confirmed ids are not ids THEN the request is refused', async () => {
    const vehicle = await newVehicle('W-SECOND4');
    await intake(vehicle.id, { confirmedOpenOrderIds: ['nope'] }).expect(400);
  });
});
