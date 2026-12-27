import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';

describe('Vehicle mileage (e2e, AUT-3636)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let admin: string;
  let otherAdmin: string;
  let vehicleId: string;

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const auth = app.get(AuthService);
    const tenant = await createTestTenant(basePrisma, 'aut3636');
    const other = await createTestTenant(basePrisma, 'aut3636-other');
    tenantId = tenant.tenantId;
    otherTenantId = other.tenantId;
    admin = `Bearer ${createTestAuthToken(auth, tenant)}`;
    otherAdmin = `Bearer ${createTestAuthToken(auth, other)}`;
    const vehicle = await createTenantAwarePrisma(
      basePrisma,
      tenantId,
    ).vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2019,
        mileage: 112500,
      },
    });
    vehicleId = vehicle.id;
  });

  afterAll(async () => {
    for (const id of [tenantId, otherTenantId]) {
      if (id) await cleanupTestTenantGraph(basePrisma, id);
    }
    await teardownTestApp(app, basePrisma);
  });

  const url = () => `/api/vehicles/${vehicleId}/mileage`;
  const record = (token: string, body: object) =>
    request(app.getHttpServer())
      .post(url())
      .set('Authorization', token)
      .send(body);
  const read = (token: string) =>
    request(app.getHttpServer()).get(url()).set('Authorization', token);

  it('WHEN a higher and then a confirmed lower reading are recorded THEN both are kept with date', async () => {
    await record(admin, { mileage: 125000 }).expect(201);
    const lower = await record(admin, { mileage: 120000 }).expect(409);
    expect(lower.body.code).toBe('VEHICLE_MILEAGE_LOWER');
    await record(admin, { mileage: 120000, confirmLower: true }).expect(201);

    const { body } = await read(admin).expect(200);
    expect(body.current).toMatchObject({ mileage: 120000, source: 'MANUAL' });
    expect(body.history.map((e: { mileage: number }) => e.mileage)).toEqual([
      120000, 125000,
    ]);
    const detail = await request(app.getHttpServer())
      .get(`/api/vehicles/${vehicleId}`)
      .set('Authorization', admin)
      .expect(200);
    expect(detail.body.mileage_reading).toEqual(body.current);
  });

  it('WHEN the order is edited after a correction THEN its reading keeps date and place', async () => {
    const prisma = createTenantAwarePrisma(basePrisma, tenantId);
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        type: 'PRIVATE',
        first_name: 'Werkstatt',
        last_name: 'Kunde',
      },
    });
    const car = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customer.id,
        make: 'VW',
        model: 'Golf',
        year: 2020,
      },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: await resolveTestMainSiteId(basePrisma, tenantId),
        customer_id: customer.id,
        vehicle_id: car.id,
        order_number: 'WO-AUT3636',
        odometer: 1125000,
        fuel_level: 50,
        status: 'INTAKE',
      },
    });
    const carUrl = `/api/vehicles/${car.id}/mileage`;
    const history = async () =>
      (
        await request(app.getHttpServer())
          .get(carUrl)
          .set('Authorization', admin)
          .expect(200)
      ).body.history as { mileage: number; recordedAt: string }[];
    await request(app.getHttpServer())
      .post(carUrl)
      .set('Authorization', admin)
      .send({ mileage: 112500 })
      .expect(201);
    const before = await history();

    await prisma.workshopOrder.update({
      where: { id: order.id },
      data: { notes: 'Handed over' },
    });

    expect(before.map((entry) => entry.mileage)).toEqual([112500, 1125000]);
    expect(await history()).toEqual(before);
  });

  it('WHEN another tenant asks THEN the vehicle is not found', async () => {
    await read(otherAdmin).expect(404);
    await record(otherAdmin, { mileage: 1, confirmLower: true }).expect(404);
  });

  it('WHEN the reading is not a whole number of kilometres THEN it is rejected', async () => {
    await record(admin, { mileage: -1 }).expect(400);
    await record(admin, { mileage: 12.5 }).expect(400);
  });
});
