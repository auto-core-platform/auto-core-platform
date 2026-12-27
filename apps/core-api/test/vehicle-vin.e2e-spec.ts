import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { VEHICLE_VIN_INVALID_CODE } from '../src/vehicle/vehicle-identity.util.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Vehicle VIN validation (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let authToken: string;

  const base = { make: 'VW', model: 'Golf', year: 2020 };

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'vehicle-vin');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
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
    await post('wvw zzz 1kz 8w 654321').expect(201);
    await post('WVWZZZ1KZ8W654321').expect(409);
  });

  it('rejects a canonical VIN against a legacy spaced row', async () => {
    await prisma.vehicle.create({
      data: { ...base, tenant_id: tenantId, vin: 'WVW ZZZ 1KZ 8W 777777' },
    });
    // The migration canonicalizes rows that exist at deploy time; run its UPDATE for this tenant.
    const migration = readFileSync(
      fileURLToPath(
        new URL(
          '../prisma/migrations/20261206140000_aut1746_canonicalize_vehicle_vin/migration.sql',
          import.meta.url,
        ),
      ),
      'utf8',
    );
    const update = migration.slice(migration.indexOf('UPDATE vehicles'));
    await basePrisma.$executeRawUnsafe(
      `${update.replace(/;\s*$/, '')} AND tenant_id = '${tenantId}'`,
    );
    const row = await prisma.vehicle.findFirstOrThrow({
      where: { vin: 'WVWZZZ1KZ8W777777' },
    });
    expect(row.vin).toBe('WVWZZZ1KZ8W777777');
    await post('WVWZZZ1KZ8W777777').expect(409);
  });

  it('allows editing other fields of a vehicle with a short legacy VIN', async () => {
    const legacy = await prisma.vehicle.create({
      data: { ...base, tenant_id: tenantId, vin: 'OLD-VIN-123' },
    });
    const res = await request(app.getHttpServer())
      .patch(`/api/vehicles/${legacy.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ vin: 'OLD-VIN-123', plate: 'W-LEGACY-1' })
      .expect(200);
    expect(res.body.plate).toBe('W-LEGACY-1');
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

  describe('short chassis numbers before build year 1981 (AUT-3647)', () => {
    const oldtimer = { make: 'Porsche', model: '911', year: 1968 };
    const send = (body: object, token = authToken) =>
      request(app.getHttpServer())
        .post('/api/vehicles')
        .set('Authorization', `Bearer ${token}`)
        .send(body);
    const get = (url: string) =>
      request(app.getHttpServer())
        .get(url)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

    it('stores and finds 8113456 for build year 1968, and refuses a data provider lookup', async () => {
      const created = await send({ ...oldtimer, vin: '8113456' }).expect(201);
      expect(created.body.vin).toBe('8113456');

      const list = await get('/api/vehicles?search=8113456');
      expect(JSON.stringify(list.body)).toContain(created.body.id);
      const search = await get('/api/search?q=8113456&types=vehicle');
      expect(JSON.stringify(search.body)).toContain(created.body.id);

      await request(app.getHttpServer())
        .post(`/api/vehicles/${created.body.id}/resolve-identity`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(400);
    });

    it('accepts a changed short number on PATCH using the stored build year', async () => {
      const created = await send({ ...oldtimer, vin: '5550001' }).expect(201);

      const res = await request(app.getHttpServer())
        .patch(`/api/vehicles/${created.body.id}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ vin: '555 0002' })
        .expect(200);

      expect(res.body.vin).toBe('5550002');
    });

    it('still refuses 16 characters for build year 2019', async () => {
      const res = await send({
        ...oldtimer,
        year: 2019,
        vin: 'WVWZZZ1KZ8W12345',
      }).expect(400);
      expect(res.body.code).toBe(VEHICLE_VIN_INVALID_CODE);
    });

    it('detects a duplicate short number within the tenant only', async () => {
      await send({ ...oldtimer, vin: '7770001' }).expect(201);
      const duplicate = await send({ ...oldtimer, vin: '777 0001' }).expect(409);
      expect(duplicate.body.code).toBe('VEHICLE_VIN_DUPLICATE');

      const other = await createTestTenant(basePrisma, 'vehicle-vin-other');
      try {
        const token = createTestAuthToken(app.get(AuthService), other);
        await send({ ...oldtimer, vin: '7770001' }, token).expect(201);
      } finally {
        await cleanupTestTenantGraph(basePrisma, other.tenantId);
      }
    });
  });
});

