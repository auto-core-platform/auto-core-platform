import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { VEHICLE_VIN_INVALID_CODE } from '../src/vehicle/vehicle-identity.util.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Vehicle VIN validation (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenantId: string;
  let authToken: string;

  const base = { make: 'VW', model: 'Golf', year: 2020 };

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'vehicle-vin');
    tenantId = tenant.tenantId;
    authToken = createTestAuthToken(app.get(AuthService), tenant);
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app);
  });

  const post = (vin: string) =>
    request(app.getHttpServer())
      .post('/api/vehicles')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ ...base, vin });

  it('stores a spaced lower-case VIN in canonical form', async () => {
    const res = await post('wvw zzz 1kz 8w 123456').expect(201);
    expect(res.body.vin).toBe('WVWZZZ1KZ8W123456');
  });

  it('rejects the same VIN in another spelling as duplicate', async () => {
    await post('WVWZZZ1KZ8W123456').expect(409);
  });

  it.each(['123', 'WVWZZZ1KZIOQ12345'])('rejects %s on POST', async (vin) => {
    const res = await post(vin).expect(400);
    expect(res.body.code).toBe(VEHICLE_VIN_INVALID_CODE);
  });

  it('validates and normalizes on PATCH like POST', async () => {
    const created = await post('WVWZZZ1KZ8W000001').expect(201);
    const url = `/api/vehicles/${created.body.id}`;
    const bad = await request(app.getHttpServer())
      .patch(url)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ vin: 'WVWZZZ1KZIOQ12345' })
      .expect(400);
    expect(bad.body.code).toBe(VEHICLE_VIN_INVALID_CODE);
    const ok = await request(app.getHttpServer())
      .patch(url)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ vin: 'wvw zzz 1kz 8w 000002' })
      .expect(200);
    expect(ok.body.vin).toBe('WVWZZZ1KZ8W000002');
  });
});
